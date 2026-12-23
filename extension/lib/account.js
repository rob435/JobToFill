/*
 * JobToFill — job-portal accounts: what a button or link on a sign-in or sign-up page does, what the page says
 * after a submit ("An account with this email already exists", "Invalid password"), which employer a shared
 * portal host is for, and which frames belong to CAPTCHA services.
 *
 * Signing in and creating accounts for you (Settings › "Sign in and create job-portal accounts for me") only
 * ever clicks what passes intent() here: a strict allow-list of sign-in / sign-up wording, never anything on
 * the deny-list (apply, submit, send, withdraw, delete, pay, "Sign in with Google"…). On an application, the only
 * clicks are those stepIntent() allows: a section's "Add" for another entry, the "Update" or "Save" of the entry
 * editor that "Add" opened (Workable's), and (Settings › "Move through multi-step applications for me") a step's own
 * "Next" or "Save and Continue", never anything that sends it; and when a cookie banner covers one of those, the
 * banner's own "Decline all" (declinesCookies()), never its "Accept".
 * Also here: whether a form is one to write to the firm with rather than to apply on (contactForm()).
 * Pure functions: used by the content scripts, the background and the unit tests. Texts are JTF.util.normalize()d
 * first.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const norm = (s) => JTF.util.normalize(s);

  // Never clicked, whatever else the text says: job applications, money, donations, deleting, other sign-in services,
  // password resets, uploads, leaving.
  const NEVER =
    /\b(apply|applying|application|applications|withdraw|delete|remove|pay|payment|purchase|buy|order|checkout|check out|donate|donating|donation|donations|unsubscribe|deactivate|forgot|forgotten|reset|recover|google|linked ?in|facebook|apple|microsoft|indeed|git ?hub|twitter|yahoo|amazon|sso|single sign|saml|dropbox|drive|upload|cancel|decline|reject|log ?out|sign ?out|guest|skip)\b/;
  // Allowed only as the one submit button of a pure sign-up or sign-in form.
  const ONLY_SUBMIT = /^(submit|send|save|done|ok|continue|next|proceed|finish|complete( registration)?|confirm)$/;

  const ACCOUNT_WORD = '(?:candidate |applicant |career |job seeker |user |new |personal |talent )*(?:account|profile)';
  const SIGN_IN =
    /^(?:sign|log) ?(?:in|on)(?: (?:now|here|securely|instead))?$|^(?:login|signin|log ?in now)$|^continue to (?:sign|log) ?in$/;
  // SuccessFactors: "Sign in to apply at Moody's" is the sign-in form's own button.
  const SIGN_IN_TO = /^(?:sign|log) ?in (?:to|and) (?:apply|continue)(?: (?:at|for|with|to) [a-z0-9 ]{1,40})?$/;
  const SIGN_UP = new RegExp(
    `^(?:(?:create|register|open|make|set up|setup|start) (?:an |my |your |a )?${ACCOUNT_WORD}(?: now)?|register(?: now)?|sign ?up(?: now)?|join(?: now| us)?|create|submit (?:my |your )?registration)$`,
  );
  const TO_SIGN_UP = new RegExp(
    `^(?:(?:create|register|open|make|set up) (?:an |my |your |a )?${ACCOUNT_WORD}(?: here| now)?|register(?: here| now| for an account)?|sign ?up(?: here| now)?|new (?:user|candidate|applicant)s?(?: (?:register|sign ?up|create (?:an |your |a )?account)(?: here| now)?)?|(?:i m |i am )?new here|(?:don t|do not) have an account(?: yet)?(?: (?:register|sign ?up|create (?:an |one|account|an account))(?: here| now)?)?|not registered(?: yet)?(?: (?:register|sign ?up|create (?:an |your |a )?account)(?: here| now)?)?|first time (?:user|here|applicant|applying))$`,
  );
  const TO_SIGN_IN =
    /^(?:(?:sign|log) ?in(?: here| now| instead)?|login|already (?:have an account|registered|a member)(?: (?:sign|log) ?in(?: here| now)?)?|(?:back|go|return) to (?:sign|log) ?in|existing (?:user|candidate|applicant)s?(?: (?:sign|log) ?in)?)$/;
  const VERIFY =
    /^(?:continue|verify|confirm|next|ok|proceed|verify (?:code|e ?mail(?: address)?|and continue|my e ?mail)|confirm (?:code|e ?mail(?: address)?))$/;
  // Workday's "Sign in with email" beside "Sign in with Google / Apple / LinkedIn": your email and a password.
  const TO_EMAIL =
    /^(?:(?:sign|log) ?(?:in|on|up)|continue|register) (?:with|using|via) (?:your |an? )?e ?mail(?: address)?(?: and password)?$|^use (?:your )?e ?mail(?: address)?(?: instead)?$/;

  /**
   * What clicking a control with this text would do, for a page of the given kind:
   *   'signin'    the sign-in form's submit ("Sign in", "Log in", "Sign in to apply at Moody's")
   *   'signup'    the sign-up form's submit ("Create account", "Register", TAL.net's "Submit Registration")
   *   'to-signup' a link from a sign-in page to the sign-up page ("Create your account", "New user?")
   *   'to-signin' a link back to sign in ("Already have an account? Sign in")
   *   'verify'    the submit of an emailed-code step ("Continue", "Verify")
   *   'to-email'  a sign-in page's "Sign in with email", beside other services' buttons
   *   'only'      "Submit" / "Continue" / "Next": only as the one submit of a pure account form
   * or null. Anything on the deny-list is null.
   */
  function intent(text) {
    const t = norm(text).slice(0, 120);
    if (!t) return null;
    // "Sign in to apply at …": the rest of the text must still be harmless.
    if (SIGN_IN_TO.test(t))
      return NEVER.test(t.replace(/^(sign|log) ?in (to|and) (apply|continue)/, '')) ? null : 'signin';
    if (NEVER.test(t)) return null;
    if (TO_EMAIL.test(t)) return 'to-email';
    if (SIGN_IN.test(t)) return 'signin';
    if (SIGN_UP.test(t)) return 'signup';
    if (TO_SIGN_UP.test(t)) return 'to-signup';
    if (TO_SIGN_IN.test(t)) return 'to-signin';
    if (VERIFY.test(t)) return 'verify';
    if (ONLY_SUBMIT.test(t)) return 'only';
    return null;
  }

  // A multi-step application's own way on to its next step: only these words ("Save & Continue" reads "save continue").
  const NEXT_STEP =
    /^(?:next|next step|next page|next section|save (?:and )?(?:continue|next|proceed)|save (?:and )?go to (?:the )?next (?:step|page)|continue to (?:the )?next (?:step|page|section)|go to (?:the )?next (?:step|page|section))$/;
  // A bare "Continue" or "Proceed": only on a page that shows it is one step of several (the content side checks).
  const NEXT_PLAIN = /^(?:continue|proceed)$/;
  // Never on the way to the next step: anything that sends, finishes, agrees, pays, buys or donates.
  const SENDS =
    /\b(?:submit|send|finish|complete|confirm|review|done|agree|accept|sign|pay|payment|purchase|buy|order|checkout|donate|donation|withdraw)\b/;
  // A section's own "Add" for another entry: Workday's "Add" and "Add Another", Greenhouse's "+ Add another education",
  // iCIMS's "Add More (Education)" and "Add More (Professional Experience)", "Add another language".
  const ADD_ENTRY =
    /^add(?: another| more| new| an?)?(?: (?:professional experience|work experience|work history|employment history|experience|job|position|employment|role|education|school|degree|qualification|language|entry))?$/;
  // The save of the editor a section's "Add" opened, which keeps the entry in its section: Workable's "Update" under
  // its Education and Experience editors, "Save", "Save education". Never "Done", "Submit" or "Save and Continue", which
  // end a step or send it (SENDS and NEXT_STEP come first); the content side presses it only inside that open editor.
  const SAVE_ENTRY =
    /^(?:update|save|save (?:entry|education|experience|work experience|employment|job|position|role|school|degree|qualification|language|changes)|save and close)$/;
  // What sends an application ("Submit", "Submit Application", "Send application", "Finish") or a purchase, payment or
  // donation ("Pay now", "Pay $49.99", "Place your order", "Complete purchase", "Buy now", "Confirm & pay",
  // "Authorize payment", "Checkout", "Donate now"): its last step. Not iCIMS's "Finish Later", which keeps the
  // application to carry on with.
  const SUBMITS =
    /^(?:submit|send|finish|complete)\b(?! later\b)|\bsubmit\b(?! later\b)|\bsend (?:my |your |the )?application\b|^apply(?: now)?$|^pay$|\bpay (?:now|with card|by card|\d+|(?:usd|gbp|eur|cad|aud|chf|jpy|inr) \d+)\b|\b(?:confirm|finish|review|continue|approve) (?:and )?pay\b|\bplace (?:my |your |the )?order\b|\b(?:complete|confirm|finish) (?:my |your |the )?(?:order|purchase|payment|checkout|donation|transaction)\b|\bbuy(?: it)? now\b|^buy$|\bpurchase(?: now)?$|\bauthori[sz]e (?:my |your |the )?(?:payment|purchase|order|charge|card|transaction)\b|^(?:express |complete |proceed to |go to |continue to )?check ?out(?: now)?$|\bdonate(?: now| today)?$|^donate (?:now|\d+|(?:usd|gbp|eur|cad|aud|chf|jpy|inr) \d+)\b|\bmake (?:a |my |your )?donation\b/;

  /**
   * What clicking a control on an application would do, for the clicks allowed there: 'next' (a step's own "Next",
   * "Save and Continue"), 'continue' (a bare "Continue" or "Proceed": only on a page that is one step of several),
   * 'add' (a section's "Add" for another entry) or 'save-entry' (the "Update" or "Save" of the entry editor an "Add"
   * opened). Null for anything else, and always for what sends it.
   */
  function stepIntent(text) {
    const t = norm(text).slice(0, 80);
    if (!t || NEVER.test(t) || SENDS.test(t)) return null;
    if (NEXT_STEP.test(t)) return 'next';
    if (NEXT_PLAIN.test(t)) return 'continue';
    if (ADD_ENTRY.test(t)) return 'add';
    if (SAVE_ENTRY.test(t)) return 'save-entry';
    return null;
  }

  // A cookie banner's own way to turn the cookies down ("Decline all", "Reject all", "Reject optional cookies",
  // "Necessary cookies only", "Only essential"): never what takes them ("Accept all", "Allow all"), nor a bare
  // "Decline" or "Reject", which may answer something else.
  const DECLINE_COOKIES =
    /^(?:decline|reject|refuse|deny)(?=(?: all| optional| non ?essential| additional| unnecessary| marketing| analytics| tracking| cookies)+$)(?: all)?(?: (?:optional|non ?essential|additional|unnecessary|marketing|analytics|tracking))?(?: cookies)?$|^(?:use |allow )?only (?:strictly )?(?:necessary|essential|required)(?: cookies)?$|^(?:strictly )?(?:necessary|essential|required)(?: cookies)? only$/;

  /** Is this a cookie banner's own "Decline all", pressed only when the banner covers a press the flow makes? */
  const declinesCookies = (text) => DECLINE_COOKIES.test(norm(text).slice(0, 60));

  /** Does this control send the application ("Submit", "Send application"): the step that is the person's? */
  const submits = (text) => SUBMITS.test(norm(text).slice(0, 80));

  /** Does this text name a control that must never be clicked (for reports and the tests)? */
  function denied(text) {
    const t = norm(text);
    return !!t && NEVER.test(t.replace(/^(sign|log) ?in (to|and) (apply|continue)\b/, ''));
  }

  // What a page says after a submit.
  const EXISTS =
    /\b(an? )?(user|account|profile|candidate|login)( account| profile)? (with|for|using|associated with|linked to) (this|that|the|your|these)( same| given| entered)? (e ?mail|user ?name|login)( address| id)?( already)? (exists|is already (registered|in use|taken|associated))|\b(this |that |the |your )?(e ?mail|user ?name)( address| id)? (you entered |provided )?(is |has )?already (been )?(registered|in use|taken|exists|used|associated with an?( existing| other)? (account|profile|user))|\b(e ?mail|user ?name)( address| id)? (is )?(in use|taken|not available)\b|\balready (an? )?(account|user|profile) (exists|registered)|\b(account|user ?name|user|profile|candidate) already exists\b|\balready have an account with (this|that|the) e ?mail|\bduplicate (account|user|e ?mail|user ?name)\b/;
  const BAD_LOGIN =
    /\b(invalid|incorrect|wrong|unrecogni[sz]ed|unknown) (user ?name|e ?mail( address)?|password|credentials|login|sign in|log in|combination)\b|\b(user ?name|e ?mail( address)?|password|login|credentials) (and|or|\/) (password|user ?name|e ?mail)( combination)? (is |are |was |were |you entered )*(invalid|incorrect|wrong|not (valid|correct|recogni[sz]ed))|\b(could not|couldn t|unable to|can t|cannot) (sign|log) (you )?in\b|\b(login|sign in|log in|authentication) (failed|unsuccessful|error)\b|\bpassword (is |was )?(incorrect|invalid|wrong)\b|\b(kennwort|passwort) ungultig\b|\bungultig(e)? (e mail|anmeldedaten|zugangsdaten)/;

  // The rest of the ways to say so: "The password you entered is incorrect." (iCIMS), "Your login details are incorrect",
  // "We don't recognise those details", "Email and password do not match", "Please check your email and password and try
  // again"; and in the languages an employer's portal may be in ("Identifiant ou mot de passe incorrect").
  const NOT_RIGHT = '(?:invalid|incorrect|wrong|not (?:valid|correct|recogni[sz]ed))';
  const BAD_DETAILS = new RegExp(
    [
      `(?:password|credentials|details|combination|user ?name)(?: (?:you|ve|have|entered|provided|supplied|gave|given|and|or|is|are|was|were|that|password|user ?name|e ?mail|address|combination)){0,8} ${NOT_RIGHT}`,
      '(?:password|credentials|details|combination)(?: \\w+){0,4} (?:do not|does not|did not|don t|doesn t|didn t) (?:match|work)',
      '(?:not|don t|didn t|doesn t|unable to) recogni[sz]e (?:\\w+ ){0,3}(?:password|credentials|details|user ?name|e ?mail|login)',
      '(?:check|verify|confirm) your (?:\\w+ ){0,3}(?:password|credentials|details)(?: \\w+){0,3} try again',
      '(?:login|sign in|log in|sign on)(?: attempt)? (?:was |is |has )?(?:not successful|unsuccessful|failed)',
      '(?:mot de passe|identifiants?)(?: \\w+){0,6} (?:incorrecte?s?|invalides?|erronee?s?|non valides?|ne correspond(?:ent)? pas)',
      '(?:passwort|kennwort|benutzername|anmeldedaten|zugangsdaten)(?: \\w+){0,6} (?:falsch|ungultig|nicht (?:korrekt|richtig|gultig)|stimm(?:t|en) nicht)',
      '(?:falsche|ungultige)[rsnm]? (?:e ?mail adresse|benutzername|passwort|kennwort|anmeldedaten|zugangsdaten)',
      '(?:contrasena|usuario|credenciales)(?: \\w+){0,6} (?:incorrect[oa]s?|invalid[oa]s?|no (?:son|es) (?:correct|valid)[oa]s?|no coinciden?)',
      '(?:password|utente|credenziali)(?: \\w+){0,6} (?:errat[aoie]|non (?:e |sono )?(?:valid[aoie]|corrett[aoie])|non corrispondono)',
      '(?:wachtwoord|gebruikersnaam|inloggegevens)(?: \\w+){0,6} (?:onjuist|ongeldig|verkeerd)',
      '(?:onjuiste?|ongeldige?|verkeerde?) (?:e ?mailadres|gebruikersnaam|wachtwoord|inloggegevens)',
    ]
      .map((x) => `\\b${x}\\b`)
      .join('|'),
  );

  // The account was made and waits for the link the site emailed: Workday's "An email has been sent to you. Please
  // verify your account." after "Create Account", and its "Verify your account before you sign in or request a
  // verification email." when it is signed in to too soon. Never "Please check your email and password and try again".
  const VERIFY_EMAIL =
    /\b(an? |the )?(verification |confirmation |activation )?e ?mail (has been|was|have been|is being) sent\b|\bwe( ve| have)? (just )?(sent|e ?mailed) (you )?(an? )?(e ?mail|link|verification|activation|confirmation)\b|\b(please )?(verify|confirm|activate) your (account|e ?mail( address)?)\b(?! (?:address )?(?:and|or) (?:your )?(?:password|user ?name|try)\b)|\bcheck your (e ?mail|inbox)\b(?! (?:address )?(?:and|or) (?:your )?(?:password|user ?name|try)\b)|\b(account|e ?mail( address)?) (is |has )?not (yet )?(been )?(verified|activated|confirmed)\b|\bunverified (account|e ?mail)\b/;

  // The account is shut for now, or may be: Workday says of any wrong password "…or your account might be locked".
  const LOCKED =
    /\b(account|user|profile|login|access)( \w+){0,3} (?:is|has been|was|have been|s been) (?:\w+ ){0,2}(?:locked|blocked|suspended|disabled)\b|\blocked out\b|\baccount (?:locked|suspended|disabled)\b|\btoo many (?:\w+ ){0,3}(?:attempts|tries|logins|sign ins)\b|\bmaximum (?:number of )?(?:\w+ ){0,2}attempts\b|\bexceeded (?:\w+ ){0,6}attempts\b|\b(?:compte|konto|cuenta|account)(?: \w+){0,4} (?:verrouille|bloquee?|gesperrt|bloquead[ao]|bloccato|geblokkeerd|vergrendeld)\b/;
  const MAY_BE_LOCKED =
    /\b(?:might|may|could)(?: \w+){0,2} (?:be|have been)(?: \w+)? (?:locked|blocked|suspended|disabled)\b/;
  /** What a sign-in page says of a locked account: 'yes', 'maybe' or ''. */
  function lockedOut(text) {
    const t = norm(text).slice(0, 4000);
    if (MAY_BE_LOCKED.test(t)) return 'maybe';
    return LOCKED.test(t) ? 'yes' : '';
  }

  // No account goes by that email, as sites say it: "We couldn't find an account with that email address." Never
  // "wrong email or password", which says neither.
  const NO_ACCOUNT =
    /\b(?:no|not find an?|t find an?|not find any|t find any|cannot find an?|unable to find an?) (?:\w+ )?(?:account|user|profile)s?(?: (?:was |were )?(?:found|exists?|registered|associated|linked|matching|matches|with|for|under))\b|\b(?:account|user|profile|e ?mail(?: address)?)(?: \w+){0,3} (?:does not|doesn t) exist\b|\b(?:account|user|e ?mail(?: address)?) (?:is |was )?not (?:found|registered)\b|\bnot (?:yet )?registered with us\b/;
  /** Does a sign-in page say nobody has an account under that email (and nothing of a password, which may be the matter)? */
  function unknownAccount(text) {
    const t = norm(text).slice(0, 4000);
    return NO_ACCOUNT.test(t) && !/\bpassword\b/.test(t);
  }

  /** Does this one message say a link to verify the account was emailed (not an error to fix)? */
  const isVerifyNotice = (text) => VERIFY_EMAIL.test(norm(text).slice(0, 600));

  /** What a page's messages (errors, alerts) say about the account: { exists, badLogin, verifyEmail }. */
  function readMessages(text) {
    const t = norm(text).slice(0, 4000);
    return {
      exists: EXISTS.test(t),
      badLogin: BAD_LOGIN.test(t) || BAD_DETAILS.test(t),
      verifyEmail: VERIFY_EMAIL.test(t),
    };
  }

  // Frames that belong to CAPTCHA services: nothing is filled or clicked inside them. hCaptcha also runs from a customer's
  // own address (Recruitee's captcha-assets.recruiteecdn.com/captcha/v1/…/static/hcaptcha.html).
  const CAPTCHA_FRAME =
    /^https?:\/\/([^/]+\.)?(google\.com|recaptcha\.net|gstatic\.com)\/recaptcha\/|^https?:\/\/([^/]+\.)?(hcaptcha\.com|newassets\.hcaptcha\.com)\/|^https?:\/\/challenges\.cloudflare\.com\/|^https?:\/\/([^/]+\.)?(arkoselabs\.com|funcaptcha\.com|geetest\.com|friendlycaptcha\.(com|eu)|mtcaptcha\.com)\/|^https?:\/\/[^?#]+\/hcaptcha(-[a-z]+)?\.html/i;
  const isCaptchaFrame = (url) => CAPTCHA_FRAME.test(String(url || ''));

  // Hosts many employers share, told apart by the address or the page (portal()).
  const SUCCESSFACTORS = /(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu|cn))$/;
  const WORKDAY_SITES = /(^|\.)myworkdaysite\.com$/;
  // Dayforce (jobs.dayforcehcm.com/en-GB/crippspeople/…), PageUp (secure.dc3.pageuppeople.com/apply/920/…), UKG and
  // BrassRing: the host, and where its address says whose it is.
  const TENANTS = [
    [/(^|\.)dayforcehcm\.com$/, (u) => u.pathname.match(/\/[a-z]{2}-[A-Z]{2}\/([^/]+)/)],
    [/(^|\.)pageuppeople\.com$/, (u) => u.pathname.match(/^\/(?:apply\/)?(\d+)(?:\/|$)/i)],
    [/(^|\.)ultipro\.(?:com|ca)$/, (u) => u.pathname.match(/^\/([^/]+)\/JobBoard/i)],
    [/(^|\.)brassring\.com$/, (u) => u.search.match(/[?&]partnerid=(\d+)/i)],
  ];
  /** Do employers share this host, so that a login there says whose it is, or is in doubt? */
  const sharedHost = (host) => {
    const h = String(host || '').toLowerCase();
    return SUCCESSFACTORS.test(h) || WORKDAY_SITES.test(h) || TENANTS.some(([at]) => at.test(h));
  };

  // Your own everyday accounts, which an employer's site may send you to: Google's careers site signs you in at
  // accounts.google.com, whose address then says "careers" and "apply" too. No portal's: no password is tried there.
  const EVERYDAY =
    /^(?:accounts\.google\.com|login\.(?:live|microsoftonline|microsoft|yahoo)\.com|(?:appleid|idmsa|account)\.apple\.com)$|(?:^|\.)(?:linkedin|facebook|github)\.com$/;
  const everyday = (host) => EVERYDAY.test(String(host || '').toLowerCase());

  /**
   * Which employer a shared portal host is for, so a login saved for one employer isn't taken for another's:
   * every SuccessFactors company lives on career8.successfactors.com (…?company=MoodysProd), and Workday's
   * shared hosts (as Dayforce's, PageUp's…) carry the tenant in the path. '' when the host itself is the employer's.
   */
  function portal(url, hints) {
    let u;
    try {
      u = new URL(url);
    } catch (err) {
      return '';
    }
    const host = u.hostname.toLowerCase();
    const h = hints || {};
    // SuccessFactors pages say so on any host: their form carries a hidden "career_company".
    if (SUCCESSFACTORS.test(host) || h.careerCompany) {
      const company = u.searchParams.get('company') || u.searchParams.get('career_company') || h.company || '';
      return company ? `company:${company.toLowerCase()}` : '';
    }
    if (WORKDAY_SITES.test(host)) {
      const m = u.pathname.match(/^\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([^/]+)/);
      return m ? `tenant:${m[1].toLowerCase()}` : '';
    }
    const [, tenant] = TENANTS.find(([at]) => at.test(host)) || [];
    const m = tenant && tenant(u);
    return m ? `tenant:${m[1].toLowerCase()}` : '';
  }

  // A contact form's own box ("Message*", "Your enquiry", "How can we help?"), and the rest of what one asks: who you are,
  // whom you write for, how to reach you and how you heard of the firm. By type, as the rules read each box.
  const MESSAGE_BOX =
    /^(your |the )?(message|enquir(y|ies)|inquir(y|ies)|quer(y|ies)|comments?|questions?)( (here|details|to us|text|body|(and|or) (comments?|questions?|quer(y|ies)|suggestions?)))?$|\bhow (can|may) (we|our team) help\b|\bwhat can we help\b|\b(nature|details|reason) (of|for) (your )?(enquiry|inquiry|query|message|contact(ing)?)\b|^(tell us|let us know)( more)? (about your (enquiry|inquiry)|how we can help)\b/;
  const WHO_WRITES =
    /^(name(\.|$)|email|phone|address\.|location$|pronouns$|exp\.(company|title)$|job\.(current(Company|Title)|referralSource)$|optIn$|page$|consent$|human$)/;
  // What only an application asks about, or says of itself.
  const OF_A_JOB =
    /\b(jobs?|role|teams?|interested in|joining|position|vacanc(y|ies)|intern(ship)?s?|graduates?|graduation|placement|trainee(ship)?|training contract|programme|program|degree|universit(y|ies)|school|salary|notice|start date|available|availability|visa|sponsor(ship)?|right to work|authori[sz]ed|skills?|experience|cv|resume|cover(ing)? letter|portfolio|linked ?in|github|qualifications?|a levels?|grades?)\b/;
  const APPLIES =
    /\b(apply|applying|application|applications|applicants?|candidates?|cv|resume|cover(ing)? letter|expressions? of interest|register(ing)? (your |an )?interest)\b/;

  /**
   * Is this a form to write to the firm with, not one to apply on: Cripps's "Contact us" (Title, names, Email, Phone,
   * Company, About you, Message) on its trainee programme's page, Broadfield's enquiry frame, Leathes Prior's "get in
   * touch with our recruitment team"? By what it asks: a box for a message and an address to answer it to, and nothing of
   * the job, no upload, no question an application has. Any sign of one and it isn't said (Roxel's application is a name,
   * an email, a "Message" and a CV; EPS's "Enquiry type" offers "Job Application"). `rows`: { type, kind, label,
   * options }, one a box; `text`: the form's own words.
   */
  function contactForm(rows, text = '') {
    const asks = rows.filter((r) => !/^(page|optIn|consent|human)$/.test(r.type || ''));
    const message = asks.filter(
      (r) => /^(textarea|editor)$/.test(r.kind) && !r.type && MESSAGE_BOX.test(norm(r.label)),
    );
    if (!message.length || !asks.some((r) => /^email/.test(r.type || '')) || APPLIES.test(norm(text))) return false;
    const others = asks.filter((r) => !message.includes(r) && !WHO_WRITES.test(r.type || '-'));
    const ofJob = (r) =>
      !!r.type ||
      /^(file|password)$/.test(r.kind) ||
      OF_A_JOB.test(norm(r.label)) ||
      (r.options || []).some((o) => APPLIES.test(norm(o)));
    return others.length <= 3 && !others.some(ofJob);
  }

  const accounts = {
    contactForm,
    intent,
    stepIntent,
    submits,
    denied,
    declinesCookies,
    readMessages,
    isVerifyNotice,
    lockedOut,
    unknownAccount,
    isCaptchaFrame,
    sharedHost,
    everyday,
    portal,
  };
  JTF.accounts = accounts;
  if (typeof module === 'object' && module.exports) module.exports = accounts;
})(typeof globalThis !== 'undefined' ? globalThis : this);
