/*
 * JobToFill — signing in to a job portal before ever creating an account there: which password to try and in what order,
 * whether anything says an account exists, and what comes next on a sign-in, sign-up or “ways in” page. Pure decisions
 * (state in, next step out): background.js reads the page and the storage, and does what next() says.
 *
 *   candidates(data, here)     → the passwords worth trying, in order: the login saved for this employer, one saved for the
 *                                site with no employer named, the default password. Never another employer's.
 *   evidence(here)             → why an account is thought to exist here: { why, at, company } or null
 *   mailbox(url), mailed(list) → the address a portal writes to its candidates from, and when it wrote to one of yours
 *   next(state)                → { do, why }: 'signin', 'retype', 'to-signin', 'to-email', 'to-signup', 'create' or 'stop'
 *   said(why, about)           → the sentence for a 'stop'
 *   signedIn(states)           → do the frames of a tab show that a sign-in was taken? 'application', 'home' or ''
 *   room(clicks, which, kind)  → may the flow still make this click? (No loop can go on for ever.)
 *   digest(), noteTry(), refuse(), release(), refusals(), spent() → the wrong passwords of the last half hour, by digest
 *   handStep(), keepLogin()    → what becomes of a sign-in typed by hand, and a login kept once it is known to work
 *
 * Why so careful: Workday is said to lock an account after about five wrong sign-ins, and a second account at an
 * employer means applications under two names.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const RESTS = 30 * 60e3; // a refused password is left alone this long
  const MOST = 3; // wrong sign-ins at one site and employer, then no more for that long

  const str = (v) => String(v == null ? '' : v).trim();
  const same = (a, b) => str(a).toLowerCase() === str(b).toLowerCase();
  const bare = (s) =>
    str(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');

  /** One site and employer: "career8.successfactors.com|company:moodysprod", "acme.wd3.myworkdayjobs.com|". */
  const placeOf = (host, portal) =>
    `${str(host)
      .toLowerCase()
      .replace(/^www\./, '')}|${str(portal).toLowerCase()}`;

  /* ----------------------------------------------------------- what to try */

  /**
   * The employer an address is for, as a name to say: "Shell" from shell.wd3.myworkdayjobs.com or careers-shell.icims.com.
   * '' for any other host, and for a name too short to read as one ("gs").
   */
  function firmAt(url) {
    const m = String(url || '').match(
      /^https?:\/\/(?:([\w-]+)\.(?:wd\d+\.)?myworkday(?:jobs)?\.com|[a-z]+-([\w-]+)\.icims\.com)(?:[/:?#]|$)/i,
    );
    const name = m ? (m[1] || m[2]).replace(/[-_]+/g, ' ').trim() : '';
    return name.length >= 4 && !/\d/.test(name) ? name.replace(/(^| )\p{L}/gu, (c) => c.toUpperCase()) : '';
  }

  // What a recruiting system adds to an employer's name: "MoodysProd", "shellplcT1", "HSBCbank".
  const ADDED =
    /(?:prod(?:uction)?|plc|ltd|limited|inc|corp|llc|ag|group|holdings?|global|international|bank|careers?|jobs|uk|emea|eu|t\d|\d+)+$/;

  /**
   * Is the employer a login was saved with (“Moody’s”, typed in Settings) this one (company:moodysprod)? By its whole name
   * or its first words, never a part of one: “Boeing” is not company:ing, nor “Bank of America” Deutsche Bank.
   */
  function sounds(employer, { portal, firm }) {
    const said = str(employer).replace(/^the\s+/i, '');
    const words = said
      .split(/[\s,&/-]+/)
      .map(bare)
      .filter(Boolean);
    const starts = words.map((_, i) => words.slice(0, i + 1).join(''));
    const name = bare(said);
    return [bare(str(portal).replace(/^\w+:/, '')), bare(firm)].filter(Boolean).some((x) => {
      const theirs = x.replace(/^the/, '');
      return (
        starts.includes(theirs) ||
        starts.includes(theirs.replace(ADDED, '')) ||
        (name.length >= 6 && theirs.startsWith(name))
      );
    });
  }

  /** Is a saved login this very employer's: its own site's, or told apart on a shared one? */
  function mine(c, here) {
    if (c.portal) return c.portal === here.portal;
    if (!JTF.accounts.sharedHost(here.host) && !here.portal) return true;
    return !!c.employer && sounds(c.employer, here);
  }

  /** The logins saved that may be used here: never one that names another employer of a shared host. */
  function logins(data, here) {
    return ((data && data.credentials) || []).filter(
      (c) => c.password && JTF.util.hostMatches(here.host, c.host) && (mine(c, here) || (!c.portal && !c.employer)),
    );
  }

  /**
   * The passwords worth trying here, in order: { source: 'saved' | 'default', id, username, password, isDefault }.
   * `here`: { host, portal, firm, email (the profile's), username (one the person typed, which is kept), useDefault, signup }.
   * On a sign-up form (`signup`) a password made up for such a form, and taken by no site yet, is no reason to sign in first.
   */
  function candidates(data, here) {
    const mineFirst = (c) => (mine(c, here) ? 0 : 1);
    const saved = logins(data, here)
      .filter((c) => !here.username || !c.username || same(c.username, here.username))
      .filter((c) => !(here.signup && c.pending))
      .sort((a, b) => mineFirst(a) - mineFirst(b) || b.host.length - a.host.length);
    const own = saved.find((c) => mine(c, here) && c.username);
    const usual = (data && data.defaultPassword) || '';
    const out = saved.map((c) => ({
      source: 'saved',
      id: c.id || null,
      username: c.username || here.username || here.email || '',
      password: c.password,
      isDefault: c.password === usual,
    }));
    // (An account under a university address, whose saved password is out of date: the default one goes with that address.)
    if (usual && here.useDefault)
      out.push({
        source: 'default',
        id: null,
        username: here.username || (own && own.username) || here.email || '',
        password: usual,
        isDefault: true,
      });
    return out.filter((c, i) => i === out.findIndex((x) => x.password === c.password && same(x.username, c.username)));
  }

  /* ------------------------------------------------- is there an account? */

  /** Whose portal an application of the log was on: its address says, or the recruiting system's name for the employer. */
  function portalOf(app) {
    const portal = JTF.accounts.portal(app.url);
    if (portal || app.ats !== 'successfactors' || !JTF.accounts.sharedHost(app.host)) return portal;
    return app.atsCompany ? `company:${str(app.atsCompany).toLowerCase()}` : '?';
  }

  const hostIn = (url) => {
    try {
      return new URL(url).hostname;
    } catch (err) {
      return '';
    }
  };

  // More boxes than a sign-up page of theirs has. A sign-in page JobToFill filled is logged as the application it stands
  // before, at the same address, so fewer say only that you got as far as the sign-in.
  const PAST_SIGNIN = { workday: 8, successfactors: 16 };

  /**
   * Was this application filled in by someone signed in? SuccessFactors' form opens to nobody else; Workday's where the
   * sign-in asked for now stands before an application too (…/apply/…): a few tenants take applications without one.
   */
  function behindSignin(app, url) {
    if (!((app.filled || 0) >= PAST_SIGNIN[app.ats])) return false;
    const applying = (u) => /\/apply(\/|$)/.test(str(u).split(/[?#]/)[0]);
    return app.ats === 'successfactors' || (applying(app.url) && applying(url));
  }

  /**
   * What says there is an account here: a login saved for this employer ('login'), the site's own word for it ('said',
   * remembered in `known`), an application sent on this very site ('sent'), one filled in behind its sign-in
   * ('filled'), or an email it sent to an account of yours ('mailed', in `known` too). A login JobToFill made that no
   * site has taken yet (`pending`) says nothing.
   */
  function evidence(here) {
    const { data, host, portal = '', url = '', known, history, profileId } = here;
    if (logins(data, here).some((c) => mine(c, here) && !c.pending)) return { why: 'login', at: 0, company: '' };
    if (known && known.exists) return { why: 'said', at: known.exists, company: '' };
    const place = placeOf(host, portal);
    const apps = (history || []).filter(
      (a) =>
        a &&
        placeOf(a.host || hostIn(a.url), portalOf(a)) === place &&
        !(a.profileId && profileId && a.profileId !== profileId),
    );
    const newest = (list, at) => list.map((app) => ({ app, at: at(app) })).sort((a, b) => b.at - a.at)[0];
    const sent = newest(
      apps.filter((a) => JTF.tracker.sentAt(a)),
      (a) => JTF.tracker.sentAt(a),
    );
    if (sent) return { why: 'sent', at: sent.at, company: str(sent.app.company) };
    const filled = newest(
      apps.filter((a) => behindSignin(a, url)),
      (a) => a.updatedAt || a.date || 0,
    );
    if (filled) return { why: 'filled', at: filled.at, company: str(filled.app.company) };
    return known && known.mailed ? { why: 'mailed', at: known.mailed, company: '' } : null;
  }

  /** The address a portal writes to its candidates from, where the employer has its own: Workday's "acme@myworkday.com". */
  function mailbox(url) {
    const m = String(url || '').match(/^https:\/\/([\w-]+)\.(?:wd\d+\.)?myworkdayjobs\.com(?:[/:?#]|$)/i);
    return m ? `${m[1].toLowerCase()}@myworkday.com` : '';
  }

  // What only somebody with an account there is sent: a recruiter's “Shell invites you to apply” has the same sender.
  const TO_A_CANDIDATE =
    /\b(?:verif(?:y|ication)|activat\w+|candidate account|password|welcome|thank you for (?:applying|your (?:application|interest))|your (?:job )?application|application (?:received|submitted|status|update))\b/i;

  /** When a portal last wrote to an account of yours from its `address`, of these messages (nylas.messages()); 0: never. */
  const mailed = (list, address) =>
    Math.max(
      0,
      ...(list || [])
        .filter((m) => (m.from || []).some((f) => same(f && f.email, address)) && TO_A_CANDIDATE.test(m.subject))
        .map((m) => (m.date || 0) * 1000),
    );

  /* -------------------------------------------- passwords already refused */

  /**
   * What stands for a password in session storage: half of a salted SHA-256 of it with its site and username. The salt is
   * the browser session's own, so nothing can be looked up from it.
   */
  async function digest(salt, place, username, password) {
    const bytes = new TextEncoder().encode([salt, place, str(username).toLowerCase(), password].join('\n'));
    const hash = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // A place's record: { tries: [{ d, at, n, refused }], lockedAt, creating }.
  const fresh = (rec, now) => ((rec && rec.tries) || []).filter((t) => now - t.at < RESTS);
  const withTry = (rec, d, now, change) => {
    const tries = fresh(rec, now);
    const old = tries.find((t) => t.d === d) || { d, n: 0, refused: false };
    return { ...rec, tries: [...tries.filter((t) => t.d !== d), { ...old, ...change(old), at: now }] };
  };
  /** A sign-in is about to be sent with this password. */
  const noteTry = (rec, d, now) => withTry(rec, d, now, (t) => ({ n: t.n + 1 }));
  /** The site refused it. */
  const refuse = (rec, d, now) => withTry(rec, d, now, (t) => ({ n: Math.max(1, t.n), refused: true }));
  /** What came back wasn't about the password (“Complete the check”, “Verify your account first”): it may go again. */
  const release = (rec, d, now) => ({ ...rec, tries: fresh(rec, now).filter((t) => t.d !== d) });
  /** Not to be sent again for now: refused, or sent twice with no answer JobToFill could read. */
  const spent = (rec, d, now) => fresh(rec, now).some((t) => t.d === d && (t.refused || t.n >= 2));
  /** The click never came to anything: it doesn't count. */
  const untry = (rec, d, now) => {
    const tries = fresh(rec, now).map((t) => (t.d === d ? { ...t, n: t.n - 1 } : t));
    return { ...rec, tries: tries.filter((t) => t.n > 0 || t.refused) };
  };
  /** The one the site is answering: the last sent and not refused yet, or ''. */
  function latest(rec, now) {
    const open = fresh(rec, now).filter((t) => !t.refused);
    return open.length ? open.reduce((a, b) => (b.at >= a.at ? b : a)).d : '';
  }
  const refused = (rec, d, now) => fresh(rec, now).some((t) => t.d === d && t.refused);
  /** Was one sent as often as it may be, with no answer JobToFill could read? It may well have signed in. */
  const unsure = (rec, now) => fresh(rec, now).some((t) => !t.refused && t.n >= 2);
  const refusals = (rec, now) => fresh(rec, now).filter((t) => t.refused).length;
  /** Every sign-in sent, whatever came of it: a site counts those it says nothing of too. */
  const sends = (rec, now) => fresh(rec, now).reduce((n, t) => n + Math.max(1, t.n), 0);
  const within = (at, now) => !!at && now - at < RESTS;

  /* ------------------------------------------------------- what comes next */

  /**
   * The next step on a sign-in ('login'), sign-up ('signup') or “ways in” ('chooser') page. The state:
   *   next       is there a password left to try (candidates(), without those spent)?
   *   typed      what the password box holds: 'next' (that one), 'yours' (typed by the person or their browser), 'other'
   *              (one refused, or put in before) or '': an old "wrong password" on the page says nothing of the first two
   *   evidence   see evidence(); exists: this page has just said so
   *   bad, absent, locked   what the page says: wrong password, no such account, account locked
   *   refusals   how many wrong sign-ins here in the last half hour; sends: those the site said nothing of too; unsure:
   *              one went twice, and nothing said how it went
   *   toSignin, toSignup    the page's own links to the other form
   *   creating   the sign-up form was gone to on purpose: by the person, or by the flow once signing in had failed. Never
   *              because a page opens on it by itself, which says nothing
   *   stuck      this password was put in the box once already and didn't stay
   */
  function next(s) {
    const stop = (why) => ({ do: 'stop', why });
    const known = !!(s.evidence || s.exists || s.locked); // (what is locked is an account)
    const over = s.locked || s.refusals >= MOST;
    if (s.kind === 'chooser') return { do: 'to-email' };
    if (s.kind === 'signup') {
      if (s.exists) return s.toSignin ? { do: 'to-signin', why: 'exists' } : stop('exists');
      const chosen = s.creating || s.typed === 'yours' || !s.toSignin;
      if (!chosen && (known || s.unsure || (s.next && !over))) return { do: 'to-signin', why: known ? 'known' : 'try' };
      return known ? stop('yours') : { do: 'create' };
    }
    if (s.locked) return stop('locked');
    if (s.refusals >= MOST) return stop('enough');
    if (s.sends >= MOST) return stop('unsure');
    if (s.absent) return !known && s.toSignup ? { do: 'to-signup', why: 'absent' } : stop('absent');
    if (s.typed === 'yours') return { do: 'signin', why: 'yours' };
    if (s.next) {
      if (s.typed === 'next') return { do: 'signin', why: 'next' };
      return s.stuck ? stop('stuck') : { do: 'retype' };
    }
    if (s.unsure) return stop('unsure');
    const wrong = s.bad || s.refusals > 0;
    if (known) return stop(wrong ? 'refused' : 'unknown');
    if (s.toSignup) return { do: 'to-signup', why: wrong ? 'refused' : 'nothing' };
    return stop(wrong ? 'maybe' : 'nothing');
  }

  // How often each of the flow's clicks may be made after one press of Fill. The longest way that ends well: “Sign In”,
  // “Sign in with email”, the saved password, the default one, “Create Account”, the form, sent back to the choice,
  // “Sign in with email”, the emailed code, signed in.
  const ROOM = { 'to-email': 3, 'to-signin': 3, 'to-signup': 1, signup: 1, login: 4, verify: 3 };
  const ROOM_IN_ALL = 12;
  const sortOf = (which, kind) => (which === 'submit' ? kind : which);

  /** May the flow still make this click? `clicks`: those since the person last pressed Fill, { which, kind }. */
  function room(clicks, which, kind) {
    const sort = sortOf(which, kind);
    return (
      clicks.length < ROOM_IN_ALL && clicks.filter((c) => sortOf(c.which, c.kind) === sort).length < (ROOM[sort] || 0)
    );
  }

  /**
   * Do the frames of a tab show that the sign-in was taken? 'application' (its form is there), 'home' (the site offers to
   * sign out: Workday's account menu, a “Sign Out” link) or ''. Never while a frame still asks for a password or a code,
   * says something went wrong, or offers to sign in: the form being gone alone proves nothing (a page still loading, a
   * “Forgot your password?” view).
   */
  function signedIn(states) {
    const list = (states || []).filter(Boolean);
    const asks = (s) =>
      /^(login|signup|verify|chooser)$/.test(s.kind) || s.passwords > 0 || s.badLogin || s.session === 'out';
    if (!list.length || list.some(asks)) return '';
    if (list.some((s) => s.kind === 'application')) return 'application';
    return list.some((s) => s.session === 'in') ? 'home' : '';
  }

  /* --------------------------------------------------------- what is kept */

  /**
   * What to do with a sign-in the person typed themselves, once the site has taken it: 'stamp' (that login is saved
   * already), 'save' (it is their default password), 'ask' or 'none'. `known`: what is remembered of the place ({ asked,
   * no }): asked once, unless a login saved for it has another password now.
   */
  function handStep(data, held, known) {
    const theirs = logins(data, held).filter((c) => !c.username || same(c.username, held.username));
    if (theirs.some((c) => c.password === held.password)) return 'stamp';
    if (data.defaultPassword && held.password === data.defaultPassword) return 'save';
    if (known && known.no) return 'none';
    if (theirs.some((c) => mine(c, held))) return 'ask';
    return known && known.asked ? 'none' : 'ask';
  }

  /**
   * Keep a login that has just worked, in `data`: the one that was used gets its employer and is no longer in doubt; one
   * saved for this employer and username with another password gets this one; else it is added (`make`). `who`: { id,
   * host, portal, firm, username, password, note }. Never touches a login of another employer on a shared host.
   */
  function keepLogin(data, who, make, now = Date.now()) {
    const here = { host: who.host, portal: who.portal || '', firm: who.firm || '' };
    const usable = logins(data, here);
    const used = usable.find(
      (c) =>
        (who.id && c.id === who.id) ||
        (who.password && c.password === who.password && (!c.username || same(c.username, who.username))),
    );
    const older = usable.find(
      (c) => mine(c, here) && c.host === who.host && (!c.username || same(c.username, who.username)),
    );
    const cred = used || older;
    if (!cred) {
      if (!who.password) return null;
      const made = make(who.host, who.username, who.password, who.portal, who.note);
      if (who.firm && who.portal) made.employer = who.firm;
      data.credentials.push(made);
      return made;
    }
    if (who.password && cred.password !== who.password)
      Object.assign(cred, { previousPassword: cred.password, password: who.password, note: who.note, updatedAt: now });
    if (!cred.username) cred.username = who.username;
    if (cred.host === who.host && who.portal && !cred.portal) {
      cred.portal = who.portal;
      if (who.firm && !cred.employer) cred.employer = who.firm;
    }
    delete cred.pending;
    return cred;
  }

  /* --------------------------------------------------------------- words */

  /** "3 October", with the year when it isn't this one. */
  function dayOf(at, now = Date.now()) {
    const d = new Date(at);
    const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
    return `${d.getDate()} ${JTF.util.monthName(d.getMonth() + 1).replace(/^./, (c) => c.toUpperCase())}${year}`;
  }

  /** "You have an account with Shell here", by what says so. */
  function have({ evidence: e, firm, host }) {
    const here = firm ? `with ${firm} here` : `on ${host}`;
    const to = firm ? `to ${firm} here` : `on ${host}`;
    if (e && e.why === 'sent') return `You applied ${to} on ${dayOf(e.at)}, so you have an account`;
    if (e && e.why === 'filled')
      return `You filled in an application ${to} on ${dayOf(e.at)}, so you should have an account`;
    if (e && e.why === 'mailed')
      return `${firm || host} emailed you from this portal on ${dayOf(e.at)}, so you should have an account`;
    return `You have an account ${here}`;
  }

  /** The password (or passwords) a site didn't take, in words: `tried`, the sources of those it refused. */
  function which({ tried = [] }) {
    const words = [
      tried.includes('saved') && 'the password saved for it',
      tried.includes('default') && 'your default password',
    ].filter(Boolean);
    return words.join(' or ') || 'that password';
  }

  /**
   * What to say when the flow stops. `about`: { firm, host, evidence, tried, email (signed in as), other (another address of
   * yours), hasDefault, maybeLocked, button (the page's “Create Account”) }.
   */
  function said(why, about) {
    const { firm, host, email, other, hasDefault, maybeLocked, button } = about;
    const site = firm || host;
    const reset = `Use “Forgot your password?” on this page to set a new one${hasDefault ? ' (your default password, if you like)' : ''}, then press Fill.`;
    // Nothing on this very page says so: the way out where it's wrong.
    const never =
      button && about.evidence && about.evidence.why !== 'said'
        ? ` If you never made one, press “${button}” yourself.`
        : '';
    const as = email
      ? ` JobToFill tried ${email}${other ? `: if your account is under ${other}, sign in with that` : ''}.`
      : '';
    const locked = maybeLocked ? ' It may also be locked for a while: the site doesn’t say which.' : '';
    const settings = 'Settings › Passwords & cards';
    switch (why) {
      case 'refused':
        return `${have(about)}, but it didn’t take ${which(about)}. ${reset}${as}${locked}${never}`;
      case 'enough':
        return `${site} has refused ${MOST} sign-ins, and sites lock an account after a few more: JobToFill won’t try again for half an hour. ${reset}${as}`;
      case 'locked':
        return `${site} says the account is locked, so JobToFill stopped: wait half an hour, or use “Forgot your password?” on this page.${as}`;
      case 'unknown':
        return `${have(about)}, but JobToFill doesn’t have its password${hasDefault ? '' : ` (no default password is set in ${settings})`}. Sign in yourself: JobToFill then asks whether to remember it. “Forgot your password?” sets a new one.${never}`;
      case 'maybe':
        return `${site} didn’t take ${which(about)}${email ? ` for ${email}` : ''}: either there’s no account for that address here, or it has another password.${other ? ` (Did you sign up as ${other}?)` : ''}${locked} To create one, open the site’s “Create account” and press Fill.`;
      case 'absent':
        return `${site} says there’s no account for ${email || 'that address'}.${other ? ` If you signed up as ${other}, sign in with that.` : ''}`;
      case 'exists':
        return `You have an account ${firm ? `with ${firm} here` : `on ${host}`} already: sign in with your password.`;
      case 'unsure':
        return `JobToFill signed in to ${site} twice and couldn’t tell whether it worked, so it won’t send that password again for now: sign in yourself.`;
      case 'yours':
        return `${have(about)}, so JobToFill hasn’t created another. Press “${button || 'Create Account'}” yourself if you do want a new one.`;
      case 'stuck':
        return `The password didn’t stay in the box: type it in yourself and sign in.`;
      default:
        return `No login for ${host} saved in JobToFill: sign in yourself, or create an account.`;
    }
  }

  const signin = {
    PAST_SIGNIN,
    RESTS,
    MOST,
    placeOf,
    firmAt,
    candidates,
    evidence,
    mailbox,
    mailed,
    digest,
    noteTry,
    refuse,
    release,
    untry,
    latest,
    spent,
    refused,
    unsure,
    refusals,
    sends,
    within,
    next,
    room,
    signedIn,
    handStep,
    keepLogin,
    dayOf,
    said,
    which,
  };
  JTF.signin = signin;
  if (typeof module === 'object' && module.exports) module.exports = signin;
})(typeof globalThis !== 'undefined' ? globalThis : this);
