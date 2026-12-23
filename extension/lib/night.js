/*
 * JobToFill — Tonight's rules: your open applications in one list, which to read and send, which need you, and which are
 * being got ready. What each item says of itself, whose turn it is to be opened or filled, and when "ready" may be said.
 * The work is lib/night-run.js's; the list is drawn by tracker/tonight.js.
 *
 * An item: { id, key (the shortlist's), url, form (the form's own address), company, role, closes, tabId | null, windowId,
 *   appId (its entry in the application log), letterId, addedBy ('run': a fill put it here; 'list': the shortlist; 'you':
 *   the popup), at, state, started (Apply for me has begun there), code (why it stands where it does: see WORDS), line (in
 *   the run's or the page's words), about (what it names), left (the first questions left, `leftCount` of them all), facts
 *   (what your profile lacks: [{ type, name }]), has (it has them now), step, total, filled, first and checks (what the
 *   last look found), unseen, waits (being filled, and held up at the site's sign-in: 'signin', or what it asks of you),
 *   docs, signin, apply and away (got ready, and its page asks you to sign in, or describes the job: its form comes after
 *   the site's own Apply; or its tab was taken somewhere else), landed (where its address led), seenAt (when its tab was
 *   first in view), loadAt and loadedAt, updatedAt }
 *   state: 'waiting' | 'opening' | 'writing' | 'prepared' | 'filling' | 'opened' | 'stopped' | 'ready' | 'closed'.
 *
 * Shared by the background, the applications page and the tests. No browser or storage access.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const DAY = 86400000;
  const LIMIT = 40; // items a profile keeps
  const AHEAD = 20; // got ready and not sent: each has a tab open and a letter kept (store.js keeps 25)
  const LOADS = 3; // pages loading at a time
  const GAP = 2000; // between two pages of one site
  const LOAD_TAKES = 60e3; // a page still loading after this didn't load
  const PATIENCE = 20e3; // how long a form in view waits for its letter and CV before it is filled without them
  const KEPT = 3 * DAY; // an item goes this long after its last change
  // Where "one after another" is, in session storage: { windowId, tabId (null: waiting), home, paused }.
  const WALK = 'nightWalk';

  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  const quoted = (s) => `“${JTF.util.cleanLabel(String(s || ''), 90)}”`;
  const hostOf = (url) => {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  };

  /* ---------------------------------------------------------- the list */

  // Being got ready: there is nothing for you to do yet.
  const UNDER_WAY = /^(waiting|opening|writing|prepared|filling)$/;

  /** Which part of the list an item is in: 'send' (read it and send it), 'you' (it needs you) or 'way' (being got ready). */
  function group(item) {
    const held =
      (item.state === 'filling' && item.waits) ||
      (item.state === 'prepared' && (item.signin || item.apply || item.away));
    if (UNDER_WAY.test(item.state)) return held ? 'you' : 'way';
    return item.state === 'ready' && !item.first ? 'send' : 'you';
  }

  /** The days until a closing date (0 today, negative once past), or null when none is known. */
  function daysLeft(closes, now) {
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(closes || '');
    if (!m) return null;
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    return Math.round((new Date(+m[1], m[2] - 1, +m[3]) - today) / DAY);
  }

  /** The nearest closing date first (one gone by says nothing of what to do first), then the oldest. */
  function order(items, closes = {}, now = Date.now()) {
    const due = (it) => {
      const days = daysLeft(it.closes || closes[it.appId], now);
      return days == null || days < 0 ? Infinity : days;
    };
    return [...items].sort((a, b) => {
      const [x, y] = [due(a), due(b)];
      return x === y ? a.at - b.at : x - y;
    });
  }

  /** An item's closing date while it is near, as it is said: "closes tomorrow"; '' when it isn't, or isn't known. */
  function closing(closes, now = Date.now()) {
    const days = daysLeft(closes, now);
    if (days == null || days > 7 || days < -7) return '';
    if (days < 0) return days === -1 ? 'closed yesterday' : `closed ${-days} days ago`;
    return days === 0 ? 'closes today' : days === 1 ? 'closes tomorrow' : `closes in ${days} days`;
  }

  /** Are two addresses one job's? Only what they name says so: a board's own number, or the job's name in the path. */
  function sameJob(a, b) {
    const { application } = JTF;
    if (!a || !b) return false;
    if (application.pageUrl(a) === application.pageUrl(b)) return true;
    const [x, y] = [application.jobIdentity(a), application.jobIdentity(b)];
    if (!x.host || !y.host || application.otherJob(a, b)) return false;
    if (x.id && x.id === y.id) return x.host === y.host || (!!x.board && x.board === y.board && x.tenant === y.tenant);
    return x.host === y.host && !x.id && !y.id && !!x.slug && x.slug === y.slug;
  }

  /** The item an application is already on the list as: by its tab, its entry in the log, or its addresses. */
  function find(list, { id, tabId, appId, key, url, form, jobUrl } = {}) {
    const by = (test) => list.find(test) || null;
    const urls = [url, form, jobUrl].filter(Boolean);
    return (
      (id && by((x) => x.id === id)) ||
      (appId && by((x) => x.appId === appId)) ||
      (key && by((x) => x.key === key)) ||
      by((x) => urls.some((u) => sameJob(x.url, u) || sameJob(x.form, u))) ||
      // (One tab goes from one application to the next: only one that names no other job is still the item's.)
      (tabId != null &&
        by((x) => x.tabId === tabId && !urls.some((u) => JTF.application.otherJob(x.form || x.url, u)))) ||
      null
    );
  }

  const GIVES_WAY = ['closed', 'opened'];

  /**
   * The list with an item on it: merged into the same application's, or new. Over LIMIT the oldest whose tab was closed,
   * then the oldest filled by hand, gives way; null when none can.
   */
  function add(list, item) {
    const old = find(list, item);
    if (old) return list.map((x) => (x === old ? { ...x, ...item, id: x.id, at: x.at } : x));
    let next = [...list, item];
    for (const state of GIVES_WAY)
      while (next.length > LIMIT) {
        const oldest = next.filter((x) => x !== item && x.state === state).sort((a, b) => a.updatedAt - b.updatedAt)[0];
        if (!oldest) break;
        next = next.filter((x) => x !== oldest);
      }
    return next.length > LIMIT ? null : next;
  }

  /** Has nothing come of an item, so that asking for it again begins afresh? Anything else on the list is left as it is. */
  const over = (item) => item.state === 'closed' || (item.state === 'stopped' && /^(held|noload)$/.test(item.code));

  /** The items still worth showing: not sent, and changed in the last three days. */
  const current = (list, now, sent = () => false) => list.filter((x) => now - x.updatedAt < KEPT && !sent(x));

  /* --------------------------------------------------------- whose turn */

  // Never opened, or opened to nothing that was got ready.
  const NOT_AHEAD = /^(noload|noform|held)$/;
  /** How many were got ready ahead and are still to be sent. */
  const ahead = (items) =>
    items.filter(
      (x) =>
        x.addedBy !== 'run' &&
        !/^(waiting|closed)$/.test(x.state) &&
        !(x.state === 'stopped' && NOT_AHEAD.test(x.code)),
    ).length;
  const isFull = (items) => ahead(items) >= AHEAD;

  /**
   * The items whose pages may be opened now: LOADS loading at a time, never two from one site, GAP between two of one
   * site, AHEAD got ready in all. `hosts`: the sites other tabs are loading a page from.
   */
  function nextToOpen(items, hosts = [], now = Date.now()) {
    const loading = items.filter((x) => x.state === 'opening');
    const busy = new Set([...hosts, ...loading.map((x) => hostOf(x.form || x.url))]);
    for (const x of items) if (now - (x.loadedAt || 0) < GAP) busy.add(hostOf(x.form || x.url));
    let free = Math.min(LOADS - loading.length, AHEAD - ahead(items));
    const out = [];
    for (const x of order(items.filter((it) => it.state === 'waiting'))) {
      const host = hostOf(x.form || x.url);
      if (free <= 0) break;
      if (busy.has(host)) continue;
      busy.add(host);
      out.push(x);
      free--;
    }
    return out;
  }

  /** The item to bring to the front next: its letter and CV written (or not to be had), a form there to fill, nothing in it yet. */
  const nextToFill = (items, closes) =>
    order(
      items.filter((x) => x.state === 'prepared' && !x.started && !x.apply && !x.away && x.tabId != null),
      closes,
    )[0] || null;

  /* ------------------------------------------------ what a run came to */

  /** The rows that hold something, on the page and on the steps left behind. */
  const filledRows = (sheet) =>
    [...(sheet.rows || []), ...(sheet.earlier || []).flatMap((s) => s.rows || [])].filter((r) => r.state === 'filled')
      .length;

  /** The row a question left by a run is about (background.js problemName: cut to 80, or the field's label). */
  const asks = (question) => (r) => [r.question, r.label].some((q) => q && JTF.util.shortName(q, 80) === question);

  /** Is there more of this form after the page a fill was made on? */
  const goesOn = (sheet) =>
    !sheet.final && !!sheet.progress && Number(sheet.progress.step) < Number(sheet.progress.total);

  /**
   * What an item becomes when a run in its tab has ended. `run`: background.js's, with its code; `sheet`: the form as it
   * stands (lib/sheets.js); `look`: what the last look found (lib/lastlook.js), null when it can't say. "Ready" takes all
   * of it: the run got to the end, it filled something, that is still there, and nothing on it looks wrong.
   */
  function judge(run, sheet, look) {
    const code = run.code || (run.state === 'error' ? 'error' : 'other');
    const left = (run.left || []).map((x) => x.question);
    const base = {
      state: 'stopped',
      code,
      line: String((run.lines && run.lines[0]) || run.message || '').slice(0, 300),
      about: String(run.about || '').slice(0, 300),
      left: left.slice(0, 3),
      leftCount: left.length,
      facts: [],
      has: false,
      step: run.step || null,
      total: run.total || null,
      filled: run.filled || 0,
      first: null,
      checks: 0,
      unseen: [],
    };
    if (code !== 'ready') return base;
    if (!base.filled) return { ...base, code: 'nothing' };
    if (!sheet || sheet.error || sheet.busy) return { ...base, code: 'unread' };
    if (filledRows(sheet) * 2 < base.filled) return { ...base, code: 'gone' };
    // There are steps to come (filled by hand, one at a time): the form isn't over.
    if (goesOn(sheet)) return { ...base, code: 'step', step: sheet.progress.step, total: sheet.progress.total };
    // Nothing is said of it but what is known: it can't tell, or a fill is still at work there.
    if (!look || look.error || look.busy) return { ...base, state: 'ready' };
    const [worst] = look.findings || [];
    return {
      ...base,
      state: 'ready',
      first: look.first || 0,
      line: look.first ? String((worst && worst.title) || '').slice(0, 300) : base.line,
      checks: (look.findings || []).length - (look.first || 0),
      unseen: [
        ...(look.unseen || []).map((s) => String(s).replace(/[.\s]+$/, '')),
        ...(sheet.unread && !(look.unseen || []).length ? ['Part of the page couldn’t be read'] : []),
      ].slice(0, 2),
    };
  }

  /**
   * What has changed on an item's page since its run ended, from the form as it stands: what the run found no longer
   * holds once you have answered it, signed in or gone on to another step. → what to change on the item, or null.
   */
  function since(item, sheet) {
    if (!sheet || sheet.error || sheet.busy) return null;
    const step = sheet.progress ? Number(sheet.progress.step) || null : null;
    if (item.state === 'ready')
      return filledRows(sheet) * 2 < (item.filled || 0) ? { state: 'stopped', code: 'gone', first: null } : null;
    if (item.state !== 'stopped' || !/^(missing|signin|terms|errors|dialog|captcha|step)$/.test(item.code)) return null;
    if (item.code === 'signin') return sheet.application && sheet.rows.length ? { code: 'in' } : null;
    if (item.step && step && step !== item.step)
      return { code: 'on', step, total: Number(sheet.progress.total) || null };
    if (item.code !== 'missing' || !item.left.length || item.leftCount > item.left.length) return null;
    const rows = item.left.map((q) => sheet.rows.find(asks(q)));
    return rows.every((r) => r && r.state === 'filled') ? { code: 'answered' } : null;
  }

  /* ------------------------------------------------------------- facts */

  // What a profile lacks, as it's said: "Your profile has no …".
  const FACTS = {
    'name.first': 'first name',
    'name.last': 'last name',
    'name.full': 'name',
    email: 'email address',
    'email.school': 'university email address',
    phone: 'phone number',
    'phone.national': 'phone number',
    'address.line1': 'address',
    'address.street': 'address',
    'address.full': 'address',
    'address.city': 'town or city',
    'address.postalCode': 'postcode',
    'address.country': 'country',
    nationality: 'nationality',
    pronouns: 'pronouns',
    'links.linkedin': 'LinkedIn address',
    'links.github': 'GitHub address',
    'links.portfolio': 'portfolio address',
    'links.website': 'website',
    'edu.school': 'school or university',
    'edu.degree': 'degree',
    'edu.field': 'field of study',
    'edu.start': 'start date for your degree',
    'edu.end': 'expected graduation',
    'edu.year': 'year of study',
    'edu.ucasPoints': 'UCAS points',
    'edu.satScore': 'SAT score',
    'exp.company': 'employer',
    'exp.title': 'job title',
    'job.startDate': 'start date',
    'job.salary': 'salary expectation',
    'job.noticePeriod': 'notice period',
    'job.locations': 'preferred locations',
    'job.workCountries': 'countries you have the right to work in',
    'job.referralSource': 'answer for how you heard about the job',
    skills: 'skills',
    languages: 'languages',
  };

  /** Does a profile have something for a type of field, asked in a plain box? */
  function holds(profile, type) {
    const v = JTF.fields.resolve(type, profile, { kind: 'text' });
    return !!v && !!String(v.text || '').trim();
  }

  /**
   * What the profile lacks, when that is all a run left: [{ type, name }], or none. `why`: LEFT_WHY's words for it, which
   * a run gives only where nothing else was tried: a plain fact (FACTS) the profile hasn't got is missing from it as much
   * where the AI was asked for it and had nothing to go on, or there is no AI. A type comes from what the run's check
   * found, else from the form's row. One the profile has something for (a second degree's start, say) isn't said to be
   * missing from it.
   */
  function facts(run, sheet, profile, why) {
    const left = run.code === 'missing' ? run.left || [] : [];
    if (!left.length) return [];
    const rows = [...(run.problems || []), ...((sheet && sheet.rows) || [])];
    const found = left.map((x) => {
      const row = rows.find((r) => r.type && asks(x.question)(r));
      const lacks = row && (x.why === why || Object.hasOwn(FACTS, row.type)) && !holds(profile, row.type);
      return lacks ? { type: row.type, name: x.question } : null;
    });
    return found.every(Boolean) ? found.slice(0, 5) : [];
  }

  const joined = (names) =>
    names.length < 3
      ? names.join(' and no ')
      : `${names.slice(0, 2).join(', no ')} and ${plural(names.length - 2, 'more thing')} it asks for`;

  /** "Your profile has no expected graduation"; for a question with no plain name, in the form's own words. */
  function factWords(facts) {
    const names = [...new Set(facts.map((f) => FACTS[f.type]))];
    if (names.every(Boolean)) return `Your profile has no ${joined(names)}`;
    const more = facts.length - 1;
    return `Your profile has nothing for ${quoted(facts[0].name)}${more ? ` and ${more} more` : ''}`;
  }

  /* ------------------------------------------------------------- words */

  const more = (item) => (item.leftCount > 1 ? ` and ${item.leftCount - 1} more` : '');
  const wants = (item) =>
    item.left && item.left.length ? `Still wants ${quoted(item.left[0])}${more(item)}` : item.line;
  const boxes = (item) => `${plural(item.filled || 0, 'box', 'boxes')} filled`;
  const stepOf = (item) => (item.step && item.total ? `step ${item.step} of ${item.total}` : '');

  /** What a stopped item says, by its code (background.js pilotRun and checkAfter give them; the last ones are Tonight's own). */
  const WORDS = {
    missing: (it) => {
      if (it.facts && it.facts.length) return it.has ? 'Your profile has it now' : factWords(it.facts);
      // Filled by hand: the rest is as you left it.
      if (it.byHand && it.leftCount)
        return `Filled. ${it.leftCount} left for you${it.leftCount === 1 ? `: ${quoted(it.left[0])}` : ''}`;
      return wants(it);
    },
    signin: () => 'Sign in or create your account',
    noform: (it) =>
      ({
        list: 'It opened a list of jobs: open the job itself',
        closed: 'Its page says this job is closed',
      })[it.about] || 'Press the site’s own Apply button, then Apply for me',
    captcha: () => 'Do the “I’m not a robot” check',
    terms: (it) => (it.about ? `Tick ${it.about}` : 'Tick what the page asks you to agree to'),
    dialog: (it) => (it.about ? `The page is asking ${quoted(it.about)}` : 'The page is asking you something'),
    errors: (it) => (it.about ? `The page says ${quoted(it.about)}` : it.line),
    documents: (it) => it.about || it.line,
    other: (it) => it.line,
    stopped: () => 'You stopped it',
    undone: () => 'You stopped it',
    error: (it) => it.line || 'Something went wrong there',
    closed: () => 'Its tab was closed',
    noload: () => 'The page didn’t load',
    asks: (it) => it.about || 'You applied to this before',
    nothing: () => 'JobToFill filled nothing here: open it and look',
    unread: () => 'JobToFill couldn’t read the page again: open it and look',
    gone: () => 'What was filled in isn’t on the page any more',
    restarted: () => 'The browser was restarted: see what is still filled in',
    held: () => 'The browser was restarted before it was got ready',
    left: () => 'Its tab went on to another page',
    step: (it) => `${stepOf(it).replace(/^s/, 'S') || 'This step'} is filled in: carry on to the next`,
    answered: () => 'You answered what it wanted: carry on there',
    in: () => 'You’re signed in: press Apply for me there',
    on: (it) => `You went on yourself${stepOf(it) ? `: it’s at ${stepOf(it)}` : ''}`,
    again: () => 'Opened again: press Apply for me there to fill it',
  };

  /** What the letter and CV of a prepared item came to. `docs`: 'both' | 'cv' | 'letter' | 'failed' | 'noai' | 'bare' | 'own'. */
  const PREPARED = {
    both: 'Letter and CV ready. It fills when you open it.',
    letter: 'Letter ready, but its CV couldn’t be tailored. It fills when you open it.',
    cv: 'CV ready, but its letter couldn’t be written. It fills when you open it.',
    failed: 'Its letter and CV couldn’t be written. It fills when you open it.',
    noai: 'It fills when you open it, with your usual CV.',
    bare: 'It fills when you open it. Your profile has no CV to put in.',
    own: 'This employer asks for your own words, so nothing was written. It fills when you open it.',
  };

  /** The one line an item says of itself. `full`: AHEAD are got ready, so those waiting wait for you. */
  function words(item, { full = false } = {}) {
    switch (item.state) {
      case 'waiting':
        return full ? `Waiting: ${AHEAD} are ready for you already` : 'Waiting its turn';
      case 'opening':
        return 'Opening its page…';
      case 'writing':
        return item.queued ? 'Its cover letter and CV are next in the queue' : 'Writing its cover letter and CV…';
      case 'prepared':
        if (item.away) return WORDS.left(item);
        if (item.signin || item.apply)
          return `${item.docs === 'both' ? 'Letter and CV ready. ' : ''}${WORDS[item.signin ? 'signin' : 'noform'](item)}`;
        return PREPARED[item.docs] || PREPARED.noai;
      case 'filling':
        if (item.waits) return item.waits === 'signin' ? WORDS.signin(item) : item.waits;
        return `Filling it in…${stepOf(item) ? ` (${stepOf(item)})` : ''}`;
      case 'opened':
        return `${boxes(item)}. Open it to see what’s left.`;
      case 'ready': {
        if (item.first) return item.line || `${plural(item.first, 'thing')} to put right before you send it`;
        if (item.first == null) return `${boxes(item)}. Read it before you send it.`;
        const seen = item.checks
          ? `Ready, ${plural(item.checks, 'thing')} worth checking`
          : `${boxes(item)}, nothing looks wrong`;
        return [seen, ...(item.unseen || [])].join('. ') + (item.unseen && item.unseen.length ? '.' : '');
      }
      default:
        return (WORDS[item.code] || WORDS[item.state === 'closed' ? 'closed' : 'other'])(item) || 'Open it and look';
    }
  }

  // Where another go may do what the last one didn't.
  const TRY_AGAIN = /^(other|stopped|undone|error|gone|restarted|nothing)$/;

  /** An item's buttons: [{ id: 'open' | 'again' | 'fact', label, primary }], two at most. */
  function actions(item) {
    const open = { id: 'open', label: 'Open' };
    const again = { id: 'again', label: 'Try again' };
    if (item.code === 'held') return [{ id: 'again', label: 'Get it ready' }];
    if (item.code === 'noload') return [again];
    if (item.code === 'asks' && item.tabId != null) return [open, { ...again, label: 'Get it ready anyway' }];
    if (/^(waiting|opening|writing)$/.test(item.state)) return [];
    if (item.state === 'closed' || item.tabId == null || (item.state === 'prepared' && item.away))
      return [{ id: 'open', label: 'Open again' }];
    if (item.state === 'stopped') {
      if (item.code === 'missing' && item.facts && item.facts.length)
        return item.has ? [{ ...again, primary: true }, open] : [{ id: 'fact', label: 'Add it' }, again];
      if (TRY_AGAIN.test(item.code)) return [open, again];
    }
    return [open];
  }

  const night = {
    LIMIT,
    AHEAD,
    LOADS,
    GAP,
    LOAD_TAKES,
    PATIENCE,
    KEPT,
    WALK,
    WORDS,
    FACTS,
    hostOf,
    group,
    order,
    daysLeft,
    closing,
    sameJob,
    find,
    add,
    over,
    current,
    ahead,
    isFull,
    nextToOpen,
    nextToFill,
    judge,
    since,
    facts,
    holds,
    factWords,
    words,
    actions,
  };
  JTF.night = night;
  if (typeof module === 'object' && module.exports) module.exports = night;
})(typeof globalThis !== 'undefined' ? globalThis : this);
