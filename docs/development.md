# Developing JobToFill

How the code is laid out, how to run it and its tests, and how to measure a change against real application forms. Start with [CLAUDE.md](../CLAUDE.md) for the rules every change keeps (it never submits an application, nothing leaves the browser except to the AI provider and Nylas, what the AI never sees, deterministic fills) and [CONTRIBUTING.md](../CONTRIBUTING.md) for how to send a change. The [feature spec](features.md) says what each behaviour is meant to do; read its section before changing one.

- [The code](#the-code)
- [What is kept, and for how long](#what-is-kept-and-for-how-long)
- [Running it](#running-it)
- [Surveying live application forms](#surveying-live-application-forms)
- [Measuring detection](#measuring-detection)
- [Measuring the AI features](#measuring-the-ai-features)
- [Page maps](#page-maps)

## The code

```
extension/
  manifest.json        Manifest V3, shared by Chromium (service worker) and Firefox (background scripts)
  background.js        injection, fill orchestration, passwords and cards for the page, menus, shortcut
  lib/                 classic scripts shared by every context (and the Node unit tests)
    fields.js          profile schema, field types, detection rules, value resolution, put together from
    fields-*.js        its parts by topic: values, profile, personal, education, documents, availability,
                       work, diversity, compliance, and rules (RULES, one ordered list)
    matcher.js         classification, section/entry planning, option matching, formatting
    sensitive.js       which questions are private, whatever their wording (kindOf(), category(), isPrivate()), ID-like
                       answers, and a CV's lines of personal details taken out (withoutDetails())
    decide.js          what a fill does with each field (fill, leave for you, ask the AI), as the benchmark scores it,
                       and the outcomes a field can end a fill in (OUTCOMES: what each allows next)
    account.js         job-portal accounts: the click allow/deny-list, "already exists" messages, shared-host employers
    geo.js             countries (ISO codes + aliases) and US/CA/AU regions
    passwords.js       saved logins and cards, password generator and page password rules
    redact.js          your details taken out of text, for bug-report snapshots, redacted page maps and what the
                       AI reads of a page; and which answers are private (privateAs()), the one rule for snapshots,
                       maps and the panel
    application.js     shared application identity, job aliases, attachment and answer eligibility
    applied.js         was the application sent: the recruiting systems' confirmation addresses and boxes, the words, and the
                       same words that mean something else
    record.js          the copy of what an application sent: what goes in it and what never does, whose words each answer
                       is, the question asked once, and the person's own wording put before the AI's draft
    sheets.js          the form as it stands, for the panel and what is built on it: the frames' rows as one list, the
                       steps left behind (kept with the tab, in memory), nothing kept back let through
    lastlook.js        what is wrong with an application before it is sent, by rules over that list: another employer's
                       name, a fact not in the profile, the length asked for, blanks; one line of it for a toast
    applied-tabs.js    which tab holds which application of the log, and what its page reported checked again
    housekeeping.js    what is put away and later removed by itself (see "What is kept, and for how long")
    tab-jobs.js        the one posting finder: a tab's trail and openers, other tabs, history, what was found (read once,
                       reads under way shared)
    before.js          what is asked before an application is begun, by every way of starting one: which question comes
                       first and its words (pick(), pure), the question kept for its tab, and what each answer does
    employer.js        the employer a form is to: what was sent there before, and whether Trackr led to the job
    night.js           Tonight's rules (pure): which group an item is in and what it says, what "ready" takes, whose
                       turn it is to be opened or filled
    night-run.js       Tonight worked a tab at a time: opened behind, its letter and CV written, filled in view, "one
                       after another"; every step from the stored list, as the worker can stop at any moment
    form-address.js    the address of a posting's own form on Lever, Ashby, Workable and Breezy
    desk.js            whether an application's CV and letter uploads wait, what is said of them, and the queue
    profile-edits.js   merge profile edits by field and persistent row ID
    store.js           profiles, settings, documents, history, backups, cover letter material and letters
    util.js            text normalization, dates, and JTF.api (browser.* in Firefox, chrome.* elsewhere)
    discover.js        Discover: registry search, Trackr dedupe, careers crawl, job boards, verification, watchlist checks
    discover-contacts.js  who to email at a firm: mailboxes, people and titles on its team and contact pages, the address pattern
    discover-sources.js   live sources: Hacker News "Who is hiring" posts, Simplify's internship lists (to leave out)
    discover-outreach.js  the speculative email the AI drafts and the checks it must pass; the AI reading a careers page, verified
    discover-research.js  the web research: people (juniors too), headcount, addresses and format a search returns, each held to the
                          sources; the addresses made from them, in every format a source gave
    discover-hooks.js     a reason to write (common ground, their work, a way to show it) and the people at a firm from your
                          university, each held to a source
    discover-finder.js    address checks: MX through DNS over HTTPS, and Hunter.io with your key (domain search, finder, mailbox check)
    ai.js              chat client: Claude (Anthropic's Messages API) and OpenAI-compatible (OpenRouter, DeepSeek,
                       custom); what each model takes (a new Claude model needs a line in CLAUDES only where it differs
                       from the newest), schemas, effort, prompt caching, streamed replies and progress, retries and rate
                       limits, errors in words, fallback; a reply that searches the web first, with its sources
    letter.js          cover letter and CV prompts, and the checks every draft must pass
    cvtex.js           your CV as LaTeX: read into a model the tailoring edits, and written back as .tex
    answers.js         AI answers to the questions a fill leaves empty: what may be sent (withheld(), sendable(),
                       fromPage() for a page's own words), limits, prompt, checks
    due.js             what an application needs next in words, for Applications, and the one thing of them all that
                       can't wait (pressing())
    answer-session.js  apply and remember answers, checking for changes while the model works
    rework.js          one written answer said differently, for the panel: how long it is, what "Shorter" aims at, whose
                       words are whose (pure), and the one call, stopped when the page or the panel goes
    jobs.js            five public sources, listing identity, status, ranking, advert checks, and which listings the log has
    advert.js          what an advert says of applying at all, by rules and in its own sentence: how many applications the
                       employer takes, what it asks for that the profile plainly hasn't; and the employers' own pages on
                       applying again (EMPLOYERS: change a row only by reading its page again)
    jobpage.js         job postings: extraction, ATS APIs, finding the description, same-job validation
    pagemap.js         page maps: the frames' maps merged into one page, and its text outline within a budget
    doctext.js         text from PDF and Word files (your CV, example letters), no dependencies
    otp.js             verification emails: the code or link in a message, and whether it is from the site asking
    nylas.js           your email through Nylas: reads codes; saves or sends an outreach email when you press it; lists
                       messages a page at a time and reads one in full, for the application tracker
    when.js            the date in an employer's email (a test due, an interview, an offer to answer), its time zone, and
                       the link to the test or the call; asks where it could be two (read())
    ics.js             one date as a calendar file
    signin.js          signing in before creating an account: what to try, what says one exists, the next step, the words
    tracker.js         the application tracker: an employer's email sorted (received, test, interview, offer, rejected),
                       put on its application, the stages, its dates (dateState()), what each needs next by the clock,
                       the funnel and where you're being cut; whether two entries are one application, and any sign
                       that one is real; the other names an employer goes by (knownAs())
    again.js           was there an application for this job before (tracker.earlier()), however it ended, by the job's
                       address, then by employer, role, office and intake; and what was sent to its employer (atFirm()).
                       Measured on real postings: tests/fixtures/data/earlier-*.json
    pdfdoc.js          PDF writer: TeX-style line breaking, embedded fonts, the letter and CV layouts
    cvcheck.js         the CV check: what a reader trips on, from the CV's own layout (lines ending on one word, the free
                       space) and words (grades, years, bullets without a number), no AI
  fonts/               Latin Modern (GUST font licence) as TrueType subsets, and English hyphenation patterns
  offscreen/           Chromium only: reads job pages' HTML for the background (its service worker has no DOMParser)
  content/             injected on demand into every frame
    dom.js             finds controls (incl. shadow DOM, closed roots too), labels, radio groups, what is hidden and what
                       shows it
    fill.js            sets values the way frameworks notice, custom dropdowns, files and upload tiles, undo
    account.js         sign-in / sign-up / code pages: what blocks the submit, CAPTCHAs, the allowed clicks
    keep.js            what a fill put in, watched for a while and put back when the page (not you) empties it
    sheet.js           a frame's fields as rows: what each asks and holds, who put it there, why it is empty, whether
                       your profile says the same; scanned again only when the page draws, never during a fill
    main.js            in-page API: fill / learn / inspect / undo / toast
    pagemap.js         a frame's page map (injected only when one is asked for), and its refs drawn for screenshots
    census.js          every other control on the page, for the map: what it is and why a fill leaves it alone
    review.js          which of a page's words are answers to what it asks, on a review page or beside a form
    given.js           the answers a page says back (a review, an error that repeats a value), for snapshots and
                       redacted maps to replace
    snapshot.js        "Save a snapshot for a bug report": the frame's form with your details taken out, and a trace
    applied.js         after a fill, in that tab: your press of the button that sends it, and the page's word that it went
    otp.js             the code-box watcher, injected on its own into secure pages once Nylas is connected
  ui/                  shared styles and helpers for the popup and settings page (ES modules); cvcheck.js draws the CV
                       check (its findings and the page's thumbnail) for the settings page and the studio, before.js what
                       is said before an application is begun, for the popup, the panel and the studio
  popup/               toolbar popup
  panel/               the panel beside the page: panel.js draws the sheet and follows the page, groups.js (pure) says which
                       group a question is in and the words, look.js the last look at its top, open.js opens it from the
                       popup, rework.js changes one written answer in its row
  map/                 the page map viewer: a tab's map to read, search, copy redacted, and click through to the page
  tracker/jobs.*       Find jobs, public list controls, search and the local shortlist, with the roles to get ready
  tracker/dates.*      What's next with its day: the test's link, the calendar file, Done, which of two dates, Set a date
  tracker/tonight.*    Tonight, at the top of Applications: the list drawn, and its buttons
  tracker/             the Applications page: every application, what it needs next and how far it got, the funnel, where
                       you're being cut, the emails to sort, the old attempts, stages set by hand and notes;
                       record.js draws what you sent, in a row's More and for the search box
  studio/              the cover letter page: find the job, write, check, preview, attach, tailor the CV
  discover/            Discover internships page: the Overview, search, careers and contact checks, email
                       drafts, the Review queue, outreach with replies sorted, watchlist
    directories.js     public list requests, partial results and cache fallback
    search-form.js     filters and saved preferences
    search.js          merge the search results and associate roles and contacts with firms
  data/firms.json      the registry Discover searches: finance and tech firms (built by scripts/firms.mjs)
  data/checks.json     every registry firm's careers pages, job boards, mailboxes and address format, found ahead of time,
                       and the firms found gone (built by scripts/firm-checks.mjs: `npm run checks`)
  options/             settings page: main.js (shell), profile.js, letters.js, email.js, passwords.js, app.js, controls.js,
                       setup.js (Get started)
tests/
  unit/                node:test, no browser
  e2e/                 the real extension in Chromium (Playwright) or Firefox (Puppeteer + remote debugging);
                       mock-ai.mjs stands in for the AI provider (every prompt the extension sends, answered as a model would);
                       ai-gate.mjs holds or fails its replies one kind at a time
  live/                surveys of live application forms listed on Trackr (not run by npm test, see below)
  bench/               the detection benchmark: real forms (a private corpus) scored field by field (see below);
                       styles.mjs saves each form's stylesheets for reading its page again
  eval/                the AI answers and cover letters scored on live forms and postings, any provider (see below)
  fixtures/            the demo/test forms; src/*.jsx are pages built with real widget libraries
                       (lib-*.html: MUI, Ant Design, Headless UI, Radix, Downshift, select2, chosen,
                       choices.js, Tom Select, form libraries and masks, Element Plus; phenom.html:
                       react-datepicker's month pickers as Phenom sets them up; editors.html:
                       Quill, TipTap, Lexical), bundled on request by serve.mjs, each printing the
                       library's own state into #state for the tests; replicas of real forms
                       (bamboohr.html: BambooHR's menu-button dropdowns and A-level questions;
                       pinpoint-accenture.html: Accenture's Pinpoint questions, react-select with
                       follow-up boxes drawn only once "Other" is chosen;
                       revolut.html: Revolut's "Select one" buttons under their questions, opening
                       virtual lists, and its links that grow a box at a time;
                       beside.html: a one-page application of the usual length for the panel (?steps, ?frame, ?sealed, ?later, ?more=N);
                       veiled.html: Brevan Howard's form, drawn under its upload and hidden until the site answers
                       (?for=ms, ?for=never);
                       last-look.html: two steps that take anything (?one, ?short a list without UCL, ?parsed a school
                       the site read wrongly, before the fill), and what the form itself registered;
                       tonight.html: one of an evening's applications (?kind=: ready, posting, tick, wants, signin or account),
                       with what was put in each box and how often it was sent in #state;
                       msforms.html: Microsoft Forms' question notes and date picker; eploy.html:
                       an upload in a dialog of its own; workday-steps.html: an application in four steps, its
                       sections' own "Add" and the Review step's "Submit"; workday-validate.html: an application in
                       five steps that checks each one only on "Save and Continue", as Workday's server does (digits-only
                       phone, an unmarked required MM/YYYY date, a 150-character floor, a lingering "Errors Found"),
                       ?lazy=1 draws a question once scrolled to, ?confirm=1 opens a submit confirmation; workday-questions.html: Lloyds'
                       application questions, each a rich-text legend over a Select that calls itself only
                       "Select One Required", its options there while its menu is open; workday-schools.html: its
                       school search, one tenant's way of showing results a page; workday-languages.html: language
                       entries read from a CV, with five levels each; dayforce-upload.html: two uploads
                       sharing an id; controls.html: every kind of control and every way to hide one, sealed web
                       components, follow-ups, folded sections, honeypots; editor-frames.html: TinyMCE and CKEditor 4 in
                       frames of their own; sealed-frame.html: a frame whose boxes are all in a closed shadow root;
                       label-sources.html: every place a form keeps a box's question; unsent-*.html: an
                       application half filled in, its answers shown every way a page shows them, for what the AI is
                       never sent; pages/: a posting that has closed and Workday's pages for a job you
                       applied for before (what a page itself says of its job); discover-home.html,
                       discover-team.html and discover-careers.html: a small firm's site, for Discover's contact and
                       careers checks);
                       sent/ the pages recruiting systems show once an application is sent, near misses, an
                       application whose last button does what its address says, and one in two steps as far as
                       its confirmation (steps.html), for the copy kept of it;
                       docs/ CVs in many PDF/Word flavours (make.mjs rebuilds them), jobs/ trimmed
                       real job pages and ATS API replies, letters/ an application and its job posting
scripts/               build, release (signing for Firefox, the GitHub release), static checks, icons, the firms registry,
                       page maps, and the count of controls a page really has (coverage.mjs)
```

## What is kept, and for how long

Everything is in the extension's own storage. `store.tidyUp()` puts away and removes what is due, by the rules in `lib/housekeeping.js` (pure, over an injected clock: `tests/unit/housekeeping.test.js`): on the daily `jtf-tidy` alarm, at start-up and after an update, at most once in 20 hours, writing only what changed. Nothing the person did or wrote goes without a stay where it is shown and can be taken back, and the clocks of what was already there start at the update (`tidy.since`), or when a backup is restored; an application from before that is never removed until _Applications_ has asked which were sent (`tidy.asked`). A new key gets a line here, with a limit and a lifetime.

Sizes are of the JSON, measured in December 2026 (on records like the tests’, and on the live lists for `jobsCache`); “about” is an estimate.

| Key (`storage.local`)                                       | Holds                                                                      | Size                                       | Limit                                                                                                           | Lifetime                                                                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`, `profileOrder`, `settings`, `jobInterests:<id>` | Your details and choices                                                   | A few KB a profile                         | None: typed by hand                                                                                             | Until deleted; `jobInterests` goes with its profile                                                                                     |
| `doc:<id>:<which>`                                          | CV, cover letter and transcript files                                      | The file and a third                       | 3 a profile, 10 MB each                                                                                         | Until replaced or the profile is deleted                                                                                                |
| `kit:<id>`                                                  | Notes, example letters, layout, the CV's text                              | About 50 KB                                | 5 MB an example file                                                                                            | Until deleted                                                                                                                           |
| `passwords`, `aiKeys`, `finderKeys`, `nylas`                | Logins, cards and keys                                                     | Under 0.2 KB each                          | None: one a site                                                                                                | Until deleted                                                                                                                           |
| `portalAccounts`                                            | Portals known to have an account of yours, or not to ask about (times)     | About 80 bytes each                        | 400: the longest unused go                                                                                      | Until pushed out; in the backup, with the logins                                                                                        |
| `history`                                                   | The application log                                                        | 0.3 KB an attempt, 3 KB with emails, dates | 2,000: old attempts go first, then attempts, then ended applications, oldest first; one still going is the last | An attempt never sent: old after 7, 14 or 30 days (2 for a box or two), deleted 60 later. The rest, _Submit_ pressed too: until removed |
| `past`                                                      | What is remembered of applications the log let go of (`tombstone`)         | 0.4 KB                                     | 1,000: the oldest go                                                                                            | Until _Forget them_, _Clear log_ or its deletion by hand; none of a box or two, or with the log off                                     |
| `record:<id>`                                               | A copy of what the application sent (`lib/record.js`)                      | About 15 KB, 25 KB with a long posting     | 500: over it, the oldest of ended applications (then of the rest) lose the posting's text, then go              | With its application in the log, moving with it when two are joined; an orphan goes at the daily tidy                                   |
| `shortlist:<id>`                                            | Saved roles, stars and notes                                               | 0.4 KB a role                              | 1,000 a profile, then _Save_ says it is full                                                                    | Closed (its board says so, or no deadline and saved 180 days ago): 30 more days, unless starred, noted or applied to                    |
| `tonight:<id>`                                              | Tonight's list: addresses, where each stands, what it waits for            | 1.3 KB an item                             | 40 a profile: the oldest whose tab was closed goes first, then the oldest filled by hand                        | Until sent, taken off, or 3 days after its last change; goes with its profile, and is in no backup                                      |
| `letters`                                                   | Letters and tailored CVs with their PDFs                                   | 10 KB, and 65 KB a PDF                     | 25, then `oldLetters`                                                                                           | Until 25 newer ones; a `quick` one while its application is logged and not sent, or its result is there                                 |
| `oldLetters`                                                | What `letters` pushed out, a letter's PDF left to be laid out again        | 10 KB a letter                             | 100                                                                                                             | 180 days on the shelf                                                                                                                   |
| `answers`                                                   | The AI's answers, by application                                           | 7 KB an application                        | 80, then `oldAnswers`                                                                                           | Until 80 newer ones                                                                                                                     |
| `oldAnswers`                                                | What `answers` pushed out                                                  | 7 KB                                       | 300                                                                                                             | 180 days on the shelf                                                                                                                   |
| `tracker`                                                   | The inbox tracker's place: ids seen, `datesRead` (once), emails to sort    | 0.1 MB when full                           | 5,000 ids, 200 emails                                                                                           | Emails to sort: 60 days                                                                                                                 |
| `outreach`                                                  | Emails to firms                                                            | About 2 KB a firm                          | 2,000, drafts going first                                                                                       | Until removed                                                                                                                           |
| `watchlist`, `watch:<id>`                                   | Firms watched, and the jobs seen at each                                   | About 5 KB a firm                          | 200 firms, 1,000 jobs each                                                                                      | Until unwatched; a `watch:` left behind goes                                                                                            |
| `jobsCache`                                                 | Find jobs' public lists                                                    | 6.9 MB with all sources (12,572 roles)     | One copy a list                                                                                                 | Reused for 12 hours, shown for 3 days if a source fails, then dropped                                                                   |
| `discoverCache`                                             | Discover's lists, checks a firm, the review queue, addresses typed by hand | About 2 MB                                 | 300 firms a kind                                                                                                | Lists 30 days, checks 90. The queue and typed addresses: until removed                                                                  |
| `quickApply`, `quickStatus`                                 | What Quick apply wrote, only when session storage is full or missing       | Under 0.2 MB each                          | 5                                                                                                               | Until the browser next starts                                                                                                           |
| `tidy`                                                      | When housekeeping ran; when you were asked about what was there before     | Bytes                                      | 1                                                                                                               |                                                                                                                                         |

In `storage.session` (memory only, gone when the browser closes): `trail:`, `tabjob:`, `sent:`, `run:`, `pilotEnded:`, `quickFirst:`, `flow:`, `secrets:`, `hand:`, `sheet:`, `airun:`, `openers:`, `before:`, `went:` with the tab's number, each removed as the tab closes; `copy:<application>` (below); `otpUsed` (100 ids), `otpClaims` (5 minutes each) and `signins` (the passwords sites refused, as salted digests, and where an account is locked, 30 minutes each). `hand:<tab>` is a sign-in typed by hand, with its password: two minutes at most (the `jtf-hand:<tab>` alarm), or until the site has answered.

- `quickApply`, `quickStatus`: what the last five Quick applies wrote, with their letter's and CV's PDFs, and where each application tab's run has got to. All of it moves to disk when session storage has no room (1 MB before Chrome 112), until the browser next starts.
- `pending-edit:<id>`: your own version of an AI answer, on its way to `answers`: gone once it is there.
- `aiLearned`: what each model of your provider turned out not to take (a setting it refuses), so it isn't tried again.

- `sheet:<tab>`: the panel's record of an application, `{ profileId, appId, url, company, role, at, steps, fine }`. What each step held when it was left: 15 steps of 160 rows, 400,000 characters (about 0.2 KB a row; the oldest steps go first, as Chrome before 112 has 1 MB for all of session storage). It starts afresh when the tab goes on to another application.
- `copy:<application>`: the same copy before you said whether to keep any, `{ at, copy, next, revise }`: 12 applications, 2 MB together (600 KB before Chrome 112), the oldest going first, until you answer. Once copies are kept, only `next`: what was read of a form again more than a minute after it was sent, which takes the copy's place if it is sent too.
- `before:<tab>`: the question asked before an application was begun there (`lib/before.js`), until it is answered: `{ kind, stop, text, way, press, page, id, at }` (`way` and `press`: how the fill was begun, for the answer to begin it again; `page`: the job it was asked about; `id`: the earlier application). `went:<tab>`: the answers given in the tab, `{ passed, anew, other, carry, page, at }`, for the entry its fill makes. What lasts is on the entries of `history`: `passed` (the kinds of question already answered of it; `spent`: it was brought up against another one there), `asked` (when the last was), `unlike` (the pages, titles and entries said to be another role) and `again` (the entry this is a second go at).
- `nightWalk`: where _Fill them one after another_ is, `{ windowId, tabId, home, paused }`, only while it runs.
- `airun:<tab>`: the AI's last run once it is over (its answers, what they rest on, the doubts), so it is there when Chromium has stopped the background worker: 200,000 characters (about 1.5 KB an answer; what the answers rest on goes first, then the oldest). Not shown on another application, whose own run takes its place.

A letter Quick apply or Apply for me wrote is marked `quick`, and its application's entry in `history` names it (`letterId`). `store.sweepQuickLetters()` keeps those an entry not sent yet, a result, a tab at work, a copy or Tonight's list names, and deletes the rest: when the browser starts, as an application's tab closes, on _Clear_ and _Clear log_, and after the daily tidy. One you deleted is never brought back: the entry only names it. With the log off, only results and tabs count.

**When storage is full.** The extension has `unlimitedStorage`, so the browser's 10 MB doesn't apply and only a full disk stops a write. `store.js` then lets go of what a page fetches again when asked (`jobsCache`, and `discoverCache` but its queue and typed addresses) and tries once more. If that fails too, the page that was saving says so and keeps what was typed, as before.

## Running it

There is no build step for development. Edit the files, then reload: **Reload** on `chrome://extensions`, or **Reload** on `about:debugging` in Firefox. `npm run chrome` / `npm run firefox` start a fresh browser with the extension loaded that reloads it automatically when files change (via [web-ext](https://github.com/mozilla/web-ext)).

```bash
npm install
npm run demo          # serves the demo and test forms at http://localhost:8080/
npm run lint          # ESLint, Prettier, file checks, and Mozilla's add-on linter on the Firefox build
npm run format        # Prettier + ESLint fixes
npm run test:unit     # fast, no browser
npm run test:resilience # targeted form, storage, writing and listing regressions (offline Chromium)
npm run test:e2e      # the extension in headless Chromium (HEADED=1 to watch; KEEPS_PAGES=1 keeps the page you leave for
                      # Back, frozen, as the browser people use does)
npm run test:firefox  # the same fill and page tests in Firefox (FIREFOX_BIN=/path/to/firefox if it isn't on PATH)
npm run build         # dist/: zips for the Chrome Web Store and Firefox Add-ons, and one to load unpacked (keeps the key)
npm run release       # a release: the signed .xpi, the Chrome zip and updates.json in dist/release/ (needs AMO API keys,
                      # see docs/install.md; -- --dry-run needs none, -- --publish makes the GitHub release).
                      # .github/workflows/release.yml (Actions › Release) runs it with --publish
```

Adding support for a new kind of field usually means adding a rule to `RULES` (`extension/lib/fields-rules.js`) and a definition to `DEFS` in the part for its topic (`extension/lib/fields-education.js` for `edu.*`, `fields-diversity.js` for `eeo.*`…), plus a case in `tests/unit/classify.test.js`.

## The panel beside the page, by hand

`tests/e2e/panel.test.mjs` opens the panel as a page of its own: a headless browser has no side panel. The real one needs a window (`HEADED=1`; on a server, `xvfb-run`). Before a release, in Chrome 116 or later, Edge and Firefox:

- [ ] It opens from the popup's _Open beside the page_, from **Alt+Shift+K** and from the page's right-click menu.
- [ ] It stays open when the page is clicked, and the row of the box you clicked is marked.
- [ ] A row pressed scrolls the page to its box and outlines it. (Chrome 141 keeps the keyboard in the panel, whatever the extension asks: hence _Show it_, never “Go to it”. If a later one moves it, the words can say so.)
- [ ] On another tab it shows that tab's own list or _Read this page_, and the first list again on the way back.
- [ ] With two windows, each panel is its own window's.
- [ ] Closing the tab closes its panel (Chrome) or moves the sidebar on to the next tab (Firefox).
- [ ] Alt+Shift+K isn't taken by the browser or the system.

## Surveying live application forms

The [reliability checks](reliability.md) explain the failure cases covered by CI and how to replay a saved form survey with altered option lists.

`tests/live/` measures JobToFill against the forms people actually apply through. It reads the programmes that are open now from Trackr's public tracker lists, then reads each form's questions through its job board's public API: Greenhouse, Ashby, and Lever's server-rendered form. No browser is needed, and nothing is ever submitted. The survey runs each form through `decide.page` so later questions see the earlier choices. It checks disabled options and the rules for leaving a question to the applicant. It reports upload slots separately and lists unanswered questions in order of frequency.

```bash
node tests/live/survey-api.mjs --limit 150                 # fetch and report (writes tests/live/survey-api-report.json)
node tests/live/survey-api.mjs --from report.json          # re-run the rules on forms fetched before
OPENROUTER_API_KEY=sk-or-… node tests/live/survey-api.mjs --from report.json --ai --forms 10
                                                           # also answer what's left with the AI, and print it
node tests/live/survey.mjs --limit 20                      # the real extension in Chromium on live forms (HEADED=1 to watch)
node tests/live/survey-sites.mjs --limit 60 --shard 0/3    # the sites with no rules: see below
node tests/live/survey-sites.mjs --from report.json        # its summary again
node tests/live/survey-descriptions.mjs --limit 30 --shard 0/3
                                                           # is the job description found? one or two jobs per site
node tests/live/survey-descriptions.mjs --from report.json # its tally again
NODE_USE_ENV_PROXY=1 node tests/live/buttons.mjs --from forms.txt --md report.md
                                                           # the popup's three buttons on live forms, AI stood in for
```

`buttons.mjs` presses _Fill this page_, _Fill + letter & CV_ and _Apply for me_ on each live form, with `tests/e2e/mock-ai.mjs` standing in for the AI provider, and reports how each run ended, what was left and why, and how long it took. Every request off the machine that isn't a GET is aborted before it leaves (a CV upload, an autosave), so no employer ever receives the test applicant's details; presses of anything that submits and confirmation pages are flagged. Multi-step forms beyond their first step need their steps saved with the employer, so those are measured on the Workday replicas in `tests/fixtures` instead.

The surveys above only reach job boards JobToFill already knows. `survey-sites.mjs` goes after the rest: the programmes on Trackr whose job page is on a site `jobpage.ats()` doesn't recognise (an employer's own careers site), up to two per site. For each it reads the job page as the letter studio does, clicks _Apply_ (only "Apply"-like links and buttons, never one in a form), and reports the controls on that page the scanner missed (Meta Careers' form, whole-page `aria-hidden`, was the first), the fields no rule recognises, and whether the job is found again from there (the wrong text taken for the job, a sign-in step that loses it). Nothing is filled or submitted. About a fifth of these sites put a bot check in front of a headless browser (Cloudflare's "Just a moment…"); those are listed, and need a person's browser.

`survey-descriptions.mjs` asks whether the letter studio finds the job's description: on Trackr's open programmes, one job per site (two per big board: Workday tenants, Greenhouse boards, Oracle, tal.net, Avature), it reads the job page as the studio does (the page itself, the board's data, a background tab, and for a posting that says little, the same programme's other postings and the employer's own pages), presses _Apply_ (never in a form) and looks again from the page that opens. Each job is graded against what Trackr says it is: _good_ (150+ words with the parts an advert has), _thin_ (the employer wrote little), _more_ (thin, with more found beside it), _wrong_, _none_, or _wall_ (a bot check that turns away the cloud machine, not a person's browser). `--targets list.json` runs a list saved before (Trackr's API takes seconds a list). The first run (90 sites, 21 November 2026) found a full description on 48 job pages; what it missed is what PageUp's form-wrapped adverts, the "nav-wrapper" and "filter-data" page layouts, job pages under a section named "apply", lists named by `?annonce=` or a search, and 3i's three-sentence postings were fixed from. Run again, 53 were good and 3i's came with its Frankfurt posting's duties; of the rest, 16 turn the cloud machine away (Cloudflare, Incapsula, Workable's 429), 5 of Trackr's links now land on a closed job's error or home page, 10 are lists or searches that name no one job (ByteDance's and TikTok's searches, a Workday board searched for "summer"), and 5 are the job's own page, read whole, that the grade calls short or unlike an advert (a Spring Insight event, a firm's early-careers hub, a LinkedIn post, a law firm's recruitment page), so every open job page the machine could reach was found. 32 internships on the finance firms' boards that Discover lists (Workday, Greenhouse, Ashby, Lever) were all found.

The first survey (117 live forms, 2,408 questions on Trackr's UK and US finance and tech trackers) is what the country-by-country right to work, job-site mapping, on-site and adjustments answers, and AI answers were built from. The rules now fill 1,546 of those questions (64%, up from 60%; about a third of the gain is the new profile answers, the rest is new and corrected rules), and about 30 right-to-work answers that were wrong for a British applicant on US forms are now right. Most of the 461 questions they still don't recognise are firm-specific, and those go to the AI.

## Measuring detection

`tests/bench/` scores the rules on 55 real application forms from the dry runs on niche Trackr postings (1,085 fields), each field with the answer a careful person with the survey applicant's profile would give. It decides every field with `lib/decide.js`, the code the fill itself decides with, and keeps from the AI what the AI round would (`answers.withheld`), so the score is what the extension does. The forms live in a private repository (they are the employers' pages); clone it beside this one. On 9 October 2026 the rules leave no wrong value and miss nothing the profile answers on them: 98.9% of the scored fields come out as expected on the fields as captured, 99.0% with each page read again; what is left is 11 questions sent to the AI that were the applicant's to answer or skip. Run it before and after a change to the rules or to `content/dom.js`, and look at every field that got worse (`tests/bench/README.md`):

```bash
npm run bench -- --save /tmp/before.json                   # the rules on the fields as captured live (under a second)
npm run bench -- --baseline /tmp/before.json               # what got better, worse or changed since
npm run bench -- --pages                                   # content/dom.js too: each saved page read again in Chromium
node tests/bench/styles.mjs --only <form>                  # a new form's stylesheets, saved beside its page
```

## Measuring the AI features

`tests/eval/` runs the AI answers and the cover letter writer, exactly as they ship, on 40 live application forms (276 questions labelled by hand) and 12 postings, for any provider and model, and scores coverage, answers that should never have been given, letters that pass their checks, cost and time; Claude can grade the writing too. Every call is recorded, so a run can be re-scored without a key. Compare models or prompt changes with it before switching (`tests/eval/README.md`; `tests/eval/CHANGES.md` says what the prompts changed last and which runs would show it worked). `--suite probes` asks three made-up forms what the real ones seldom do: choices to work out, planted instructions, four questions that need four stories. `--suite rework` changes 16 answers as the panel beside the page does, checks the limit, the facts kept and that nothing was invented, and writes each before and after to `pairs.md`.

```bash
OPENROUTER_API_KEY=sk-or-… npm run eval -- --provider openrouter --model deepseek/deepseek-v4.1-flash --split train
npm run eval:scoreboard
```

## Page maps

A page map is a page as JobToFill sees it, written out for a reader who can't see the screen: an AI model reading it as text, or you in a terminal. It is an outline in reading order, through shadow DOM and into every frame, of the page's landmarks, headings and text; every field the fill scans, with a ref (`f1`, `f2`…), its question, options, what it holds and what the rules take it for; the buttons that act on the form (`b1`…, with what they do: next, back, submit, upload, accept or reject cookies…); every other control and why a fill leaves it alone (`x1`…); and the frames (`i1`…). Above the outline: the page's title and address, the job site and widget libraries it is built with, the step of a multi-step form, alerts, dialogs and cookie banners.

```
PAGE "Senior Engineer at Acme - Greenhouse-style application" http://localhost:8080/greenhouse.html  lang=en  platform=greenhouse
FIELDS 24 (4 required, 23 filled, 0 invalid)  ACTIONS 1
# Apply for Senior Engineer
[form]
  f1 text* "First Name" filled → name.first ✓ fill=filled
  f7 file "Cover Letter" no file → file.coverLetter ✗ no value fill=nothing to put
  f11 select "Are you legally authorized to work in the United States?" [Yes | No] chosen "Yes" → job.authorized ✓ fill=filled
  f21 select "Gender" [Male | Female | Decline To Self Identify] filled (answer withheld) → eeo.gender ✓ fill=filled
  b1 submit "Submit Application" (submit)
```

`→ name.first ✓` identifies a first name with a profile answer. `✗ no value` means the answer is missing. `✗ no match` means none of the available options match the answer. `(none: for AI)` marks a possible question for the AI. The map and _Show detected fields_ use `decide.preview` and never open menus to discover their options. A long page is cut to a budget (24,000 characters unless you say otherwise): page text far from the form goes first, then the tail of long option lists, then navigation links. Fields and buttons are never left out, and the last line says what was.

**Every control is accounted for.** Where a page has more than its fields, a `CONTROLS` line counts them all, by what they are. A control in sight that is no field stands where it is in the outline (`x4 time "Best time to call" (only you can fill it)`); the rest come after it, under `HIDDEN` and `LEFT ALONE`:

```
CONTROLS 38: 8 fields, 4 hidden until you answer something, 1 under another tab, 3 in a closed section, 8 decoys, …; 2 values the page keeps for itself (authenticity_token, job_id)
  f5 radio "Do you need a visa to work in the UK?" [Yes | No] none chosen shows 2 more on "Yes" → job.sponsorship ✓
HIDDEN 11
  x4 text "Which visa do you hold?" (hidden until f5 is "Yes")
  x8 text "Previous street" (hidden: in the closed section "Previous addresses")
LEFT ALONE 16
  x20 text "Website" (decoy: there to catch robots, never filled)
```

`content/census.js` sorts them from what `dom.collect(doc, { rest })` says of each control it doesn’t return: `why` is `disabled`, `inert`, `readonly`, `captcha`, `chrome` (the site’s own), `part` (a widget’s own box), `trap`, `hidden` or `none` (a kind the fill can’t answer). What shows a hidden box is only ever what the page itself says: `aria-controls` and GOV.UK’s `data-aria-controls`, Bootstrap’s `data-target`, a closed `<details>`, a tab, an `aria-expanded="false"` heading before it, an attribute naming another control (`data-show-if="visa=Yes"`), or “If yes, …” straight after a Yes/No question. A fill can use it too: such a field’s descriptor carries `reveals: [{ answer: 'Yes', count: 2 }]` (`answer` is `''` when the page doesn’t say which), and a field without it can still draw new ones.

```bash
node scripts/pagemap.mjs greenhouse.html                   # a demo form from tests/fixtures, by its name
node scripts/pagemap.mjs https://job-boards.greenhouse.io/figma/jobs/5458801004
node scripts/pagemap.mjs greenhouse.html --fill            # fill it with the test profile first, then map it
node scripts/pagemap.mjs <page> --screenshot page.png      # and a full-page screenshot with every ref drawn on
node scripts/pagemap.mjs <page> --json map.json            # the whole map as JSON (rects, rules, validity, paths…)
node scripts/pagemap.mjs <page> --max-chars 8000 --wait 3000 --headed
```

It runs the real extension in Chromium, as the end-to-end tests do, with their test profile, and never clicks or submits anything (`--fill` fills the way the Fill button does). A map says what is picked in a field, never what is typed in it, and not which answer a private question has (`redact.privateAs()`: diversity, health, legal, ID); `--values redacted` also turns your details, and the answers the page shows back (`content/given.js`), into placeholders everywhere, as snapshots do, and `--values full` shows what is typed too (for test profiles). Passwords, file names and hidden inputs' values are never on a map. Bug-report snapshots carry the redacted map as `pageMap` in their `jtf-trace` JSON. The popup’s _Page map_ shows the same map in `map/map.html?tab=<id>` (made with `values: 'state'`, budget 60,000 characters). Clicking a line sends `jtf:pagemap-reveal` (`{ tabId, frameId, ref }`), which brings the tab forward and calls `__jtf.pageMapReveal(localRef)` in that frame to scroll the element to the middle and outline it for two seconds. _Copy for an AI chat_ and _Save as text_ use `values: 'redacted'`, whose text the background also clears of the site’s saved logins. The page map's walker (`content/pagemap.js`) goes into a page only when a map is asked for (the background's `jtf:pagemap` message), never with a fill.

### Watching a fill for fidgeting

`scripts/churn.mjs` presses one of the popup's three buttons on a fixture (or a live page) with a recorder in the page, and prints what a person watching would have seen: each answer rewritten, each list opened again, each time the focus came back and an outline was redrawn, how often the page scrolled and turned back, and how long it took. Nought is the aim; a list the AI answers is opened twice, once to read what it offers and once for the answer.

```bash
node scripts/churn.mjs greenhouse.html ashby.html          # Fill this page
node scripts/churn.mjs quick workday-prompts.html          # Fill + letter & CV
node scripts/churn.mjs auto workday-steps.html --json      # Apply for me, every change with its time
```

`tests/e2e/steady.test.mjs` holds a spread of fixtures to it (`steady()` in `tests/e2e/churn.mjs`), and tests that what went in stays in with `late-parser.html`, a site that reads the CV long after the fill (`?late=6000`), once or again and again (`&wipes=9`). `tests/e2e/emptied.test.mjs` tells the page’s doing from yours: each test empties boxes as a site does (or you do, with _Add_, a list’s × or your keys) and looks at what goes back in and what is said (`emptied.html`, whose parts `?with=` picks). `tests/e2e/leaving.test.mjs` leaves pages in the middle of their fill.

### What a hidden tab costs

`scripts/hidden-tabs.mjs` runs _Apply for me_ (no AI) on a fixture in the tab in front, in one behind another, and in one that has been behind for a while, in a real window whose hidden tabs Chrome slows down as it does for people. Playwright switches that off twice over, with three switches and by telling every page that it is in view, so `launch({ slowsHidden: true })` drops the switches and the script takes the rest back, then checks what the page itself says (`document.visibilityState`).

```bash
xvfb-run -a node scripts/hidden-tabs.mjs greenhouse-remix.html workday-validate.html --wait 330
```

Seconds from the press to the end, two runs, December 2026, on four cores that were busy with other work:

| Fixture                                      | In front | Behind     | Behind for 330 s first | Filled                  |
| -------------------------------------------- | -------- | ---------- | ---------------------- | ----------------------- |
| `greenhouse-remix.html` (react-select lists) | 9.9, 6.7 | 27.6, 26.5 | 790, 737               | 14 boxes each time      |
| `workday-validate.html` (three steps)        | 9.3, 10  | 16.7, 16   | 15.8, 17               | 20 boxes and 2 steps on |

What goes in is the same; how long it takes is not. Chrome runs a hidden page's timers once a second, and those that set one another going once a minute when it has been hidden for five. Which of a form's waits meet that rule wasn't looked into: by these times the first form's do many times over, and the second's never. As nobody can tell beforehand, Tonight only fills a form in view.

### Is every control seen?

`scripts/coverage.mjs` checks the page map against the page itself. It counts a page’s controls from outside the extension, through Chromium’s debugging protocol (the DOM with closed shadow roots and frames, and the accessibility tree’s roles, names and required marks), then looks each one up in the map. One the map can’t account for is _missed_; it also lists controls in sight that are no field, and names, options and required marks the two read differently.

```bash
npm run coverage -- --all                                 # every page in tests/fixtures
npm run coverage -- greenhouse.html --verbose             # each control and where the map has it
npm run coverage -- https://jobs.lever.co/… --apply       # a live posting, through its Apply link to the form
npm run coverage -- <page> --json out.json --wait 6000
```

Nothing is filled, clicked or sent, and on a live page every request that isn’t a read is blocked. `tests/e2e/coverage.test.mjs` runs it over every fixture: none may miss a control, and a control in sight that is no field needs a line in that file saying why.
