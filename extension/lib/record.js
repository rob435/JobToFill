/*
 * JobToFill — a copy of what you sent: the answers, the letter, what tailoring changed in the CV and the job's
 * description, kept with the application in your log so you can read it before the interview. What a page held is read by
 * content/sheet.js as you leave it and put together, step by step, by lib/sheets.js; here it becomes one copy.
 *
 * Kept (record:<application id> in storage.local, store.js saveRecord) only once you have said so: settings.keepSent is
 * null until you are asked, and until then a copy is in memory only (copy:<application id> in storage.session). Never in
 * a copy: diversity, health, legal and ID answers, declarations and opt-ins, passwords and cards, your address, your date
 * of birth, somebody else's details. They are counted, no more.
 *
 *   { v, id, at, sentAt, profileId, url, company, role,
 *     posting: { title, company, location, url, text } | null,
 *     answers: [{ question, value, section, step, kind, type, by, local?, doubt?, cut? }],
 *     steps: [{ key, place, label, at, sent, left, files, letter }], left, more, letter: { id, text, name } | null,
 *     cv: { name, changes } | null, files: [names] }
 * `step`: the answer's place in `steps`. `kind`: 'essay' for a written answer, else the box's. `by`: 'you', 'ai' (as it
 * wrote it), 'edited' (it wrote it, the words are yours now), 'rules' (your profile) or 'page'. `local`: shown to you and
 * never put in a prompt (right to work, salary, notice, contact details). `doubt`: what the fact check said of an AI
 * answer you left as it was. `left`: answers not kept; `more`: ones there was no room for. Sent again with other answers,
 * the copy is still of what went first, and says what the later ones said otherwise: `later`: [{ at, answers, letter,
 * cv, files }].
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const ANSWERS = 80; // answers in one copy
  const VALUE = 6000; // characters of one answer
  const POSTING = 20000; // characters of the job's description
  const LETTER = 20000;
  const COPIES = 12; // applications in memory
  const MEMORY = 2e6; // characters of them together; Chrome before 112 has 1 MB for everything a session keeps
  const SMALL_MEMORY = 600e3;
  const ASKS = 3; // times the question comes up on a page
  const LATER = 3; // times an application was sent again, in its copy
  const OWN_WORDS = 12; // words a written answer has at least for the AI to draw on it (answers.js relevantPrevious)

  const norm = (text) => JTF.util.normalize(text);
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const wordsIn = (text) => (String(text).match(/\S+/g) || []).length;

  /* ------------------------------------------------ what never goes in a copy */

  // Kinds of question (answers.category()) and kinds of field (lib/fields*.js).
  const NEVER = new Set(['secret', 'optin', 'identity', 'eeo', 'consent', 'legal', 'health']);
  const NEVER_TYPES =
    /^(eeo|cc|account|billing)\.|^(consent|optIn|otp|dob|age|pronouns|referee)$|^name\.prefix$|^exp\.(supervisor|employerPhone)$|^job\.(adjustments|clearance\w*)$|^compliance\.(?!previously)|^address\.(line\d|street|full|postalCode|type|deliveryInstructions)$/;
  // The same asked in words no rule knows.
  const NEVER_ASKED =
    /\b((home|postal|street|permanent|current|term time) address|address line|post ?code|zip ?code|date of birth|birthday|how old are you|next of kin|emergency contact|referees?|reference (name|email|phone|contact)|(name|email|phone)( address| number)? of (your |a )?(referee|reference))\b/;
  // Yours to read, and nobody else's: never in a prompt.
  const LOCAL_TYPES =
    /^(name|contact|address)\.|^(email|phone)\b|^(nationality|citizen|location)$|^personal\.dualNationality$|^job\.(authorized|sponsorship|visa\w*|permanentRight|workCountries|rightType|visitorVisa|salary|noticePeriod|employmentObligations|nonCompete|otherOffers)$/;
  const LOCAL_ASKED =
    /\b(right to work|work (permit|authori[sz]ation|eligibility)|authori[sz]ed to work|visas?|sponsor\w*|immigration|citizen\w*|nationalit\w*|settled status|salar\w*|compensation|remuneration|pay expectations?|hourly rate|notice period|non compete|e ?mails?|(tele)?phone|mobile|contact (number|details)|arbeitserlaubnis|aufenthalts\w*|gehalt\w*|kundigungsfrist|salaire|remuneration|preavis)\b/;

  /** Is a field's answer left out of the copy: only that it was answered is counted? */
  function neverKept(row) {
    const about = row.about || JTF.answers.category(row) || '';
    return !!row.hidden || NEVER.has(about) || NEVER_TYPES.test(row.type || '') || NEVER_ASKED.test(norm(row.question));
  }

  const isLocal = (row) => LOCAL_TYPES.test(row.type || '') || LOCAL_ASKED.test(norm(row.question));

  /* ------------------------------------------------------- one step's answers */

  /** What a saved answer or the AI's run gives a list as, in one string, as a box shows it. */
  const flat = (value) => (Array.isArray(value) ? value.join(', ') : String(value == null ? '' : value));

  /** Is what a box holds what was put there? (The page may have tidied its spaces, or cut it at its limit.) */
  function holds(now, wrote) {
    const [a, b] = [norm(now), norm(flat(wrote))];
    return !!b && (a === b || (a.length > 80 && b.startsWith(a)));
  }

  const keyOf = (row) => JTF.answers.questionKey({ question: row.question, section: row.section });

  /**
   * The one item of `list` (saved answers, a run's) that is about a row's question: by its words and heading, else by its
   * words alone where one row and one item have them. Null for none, or where it could be another's.
   */
  function about(row, rows, list) {
    const exact = list.filter((i) => i.key === keyOf(row));
    if (exact.length && rows.filter((r) => keyOf(r) === keyOf(row)).length === 1) return exact[0];
    const asks = (r, q) => {
      const said = norm(JTF.util.cleanLabel(q, 600));
      return [r.question, `${r.section}: ${r.question}`].some((t) => norm(t) === said);
    };
    const hits = list.filter((i) => asks(row, i.question));
    // (The same answer in two saves of one application is one item.)
    const one = hits.length && hits.every((i) => i.key === hits[0].key && norm(i.question) === norm(hits[0].question));
    return one && rows.filter((r) => asks(r, hits[0].question)).length === 1 ? hits[0] : null;
  }

  /**
   * Whose words a box holds, and what the AI had written for it: { by, wrote }. A step gone back to is a new page, which
   * no longer knows who filled it: the same answer is still whoever's it was (`before`).
   */
  function whose(row, saved, ran, before) {
    const draft = saved ? (saved.draft != null ? saved.draft : saved.value) : ran ? ran.value : '';
    const wrote = flat(draft);
    if (row.by === 'ai' || row.by === 'rules') return { by: row.by, wrote };
    if (wrote && holds(row.value, wrote)) return { by: 'ai', wrote };
    if (row.by === 'you') return { by: wrote ? 'edited' : 'you', wrote };
    if (before && norm(before.value) === norm(row.value)) return { by: before.by, wrote };
    if (saved && saved.draft != null && holds(row.value, saved.value)) return { by: wrote ? 'edited' : 'you', wrote };
    return { by: 'page', wrote };
  }

  const DOUBT = /^check this is true/i;

  /** A short name for a step, the same whenever it is read: its page and what it asks first (sheets.stepKey). */
  function short(key) {
    let n = 5381;
    for (const ch of String(key)) n = ((n * 33) ^ ch.charCodeAt(0)) >>> 0;
    return n.toString(36);
  }

  /** What a step tells it from another of the same form by: "2 My Experience", '' on a page that counts no steps. */
  const placeOf = (step) => (step.progress ? norm(`${step.progress.step || ''} ${step.progress.label || ''}`) : '');

  /**
   * One step as it goes in a copy: { key, place, label, at, sent, left, files: [{ name, what }], letter, answers, mine },
   * `mine` the written answers whose words are the person's, for their saved answers (see revisions()).
   */
  function stepOf(step, { drafts = [], ran = [], before = [], sent = false }) {
    const out = {
      key: short(step.key),
      place: placeOf(step),
      label: str(step.label, 80),
      at: step.at || 0,
      sent,
      left: 0,
      files: [],
      letter: '',
      answers: [],
      mine: [],
    };
    // (A file the page was still taking when it was left went with it, or the page would have said.)
    const rows = (step.rows || []).filter((r) => r.state === 'filled' || r.why === 'sending');
    for (const row of rows) {
      if (/^(human|securityCheck|page|na)$/.test(row.type || '')) continue;
      if (neverKept(row)) {
        out.left++;
        continue;
      }
      if (row.kind === 'file') {
        const what = { 'file.resume': 'cv', 'file.coverLetter': 'letter' }[row.type] || '';
        for (const name of row.files || []) out.files.push({ name: str(name, 160), what });
        continue;
      }
      const value = str(row.value, VALUE).trim();
      if (!value) continue;
      // A letter typed or pasted in a box is the letter, not an answer.
      if (row.type === 'coverLetter' && wordsIn(value) > 40) {
        out.letter = str(row.value, LETTER);
        continue;
      }
      const key = questionOf(row);
      const was = before.find((a) => questionOf(a) === key);
      const saved = about(row, rows, drafts);
      const run = about(row, rows, ran);
      const { by, wrote } = whose(row, saved, run, was);
      const essay = JTF.answers.answerKind(row) === 'essay';
      const a = {
        question: str(row.question, 600),
        value,
        section: str(row.section, 120),
        kind: essay ? 'essay' : str(row.kind, 20),
        type: str(row.type, 60),
        by,
      };
      if (isLocal(row)) a.local = true;
      if (String(row.value).trim().length > VALUE) a.cut = true;
      const doubts =
        run && by === 'ai' && holds(value, run.value) ? (run.warnings || []).filter((w) => DOUBT.test(w)) : [];
      if (doubts.length) a.doubt = str(doubts.join(' · '), 600);
      else if (by === 'ai' && was && was.doubt && norm(was.value) === norm(value)) a.doubt = was.doubt;
      out.answers.push(a);
      if (essay && row.by === 'you' && !a.local && !a.cut) out.mine.push({ row, saved, run, wrote, by });
    }
    return out;
  }

  /** A question where it stands: what tells two answers apart. */
  const questionOf = (a) => `${norm(a.section)}#${norm(a.question)}`;

  /* --------------------------------------------------------- the whole copy */

  /** The steps of a copy as stepOf() gives them. */
  const stepsOf = (record) =>
    ((record && record.steps) || []).map((s, i) => ({
      ...s,
      letter: s.letter ? (record.letter || {}).text || '' : '',
      answers: record.answers.filter((a) => a.step === i),
    }));

  const answered = (s) => s.answers.length + s.left + s.files.length;

  /**
   * The steps of the copy so far with those the tab holds now: a step read again takes its own place, and one the browser
   * no longer has (closed overnight, or filled in another tab) stays. Not a page that emptied its form once it was sent.
   */
  function joined(before, now) {
    const out = [...before];
    for (const step of now) {
      const i = out.findIndex((s) => s.key === step.key);
      if (i < 0) out.push(step);
      else if (step.at >= out[i].at && !(out[i].sent && answered(step) < answered(out[i]) / 3))
        out[i] = { ...step, sent: step.sent || out[i].sent };
    }
    // Asked again under the same heading, the later answer stands: the same step under another name (an error above it),
    // the form in a second tab. Two steps that count themselves apart each asked it ("Please explain" on 2 and on 3).
    const last = new Map();
    const apart = (a, b) => a.place && b.place && a.place !== b.place;
    for (const step of [...out].sort((a, b) => b.at - a.at)) {
      const later = [...last.values()].filter((s) => s !== step && !apart(s, step));
      const asked = new Set(later.flatMap((s) => s.answers.map(questionOf)));
      last.set(step.key, { ...step, answers: step.answers.filter((a) => !asked.has(questionOf(a))) });
    }
    return out.map((s) => last.get(s.key)).filter((s) => answered(s) || s.letter);
  }

  /** The job as it was advertised, from the job already found for the tab; null when its description isn't known. */
  function postingOf(job) {
    const text = str(job && job.description, POSTING).trim();
    if (!text) return null;
    const { title, company, location, url } = job;
    return {
      title: str(title, 200),
      company: str(company, 120),
      location: str(location, 200),
      url: str(url, 2000),
      text,
    };
  }

  /**
   * The copy's letter and CV: of what JobToFill wrote for this application (`letter`: the entry of the saved letters),
   * only what the form really took, told by the name of the file its upload shows.
   */
  function documentsOf(steps, letter, was) {
    const files = steps.flatMap((s) => s.files);
    const shows = (name) => !!name && files.some((f) => f.name === name);
    const typed = (steps.filter((s) => s.letter).pop() || {}).letter || '';
    const written = letter && letter.text ? { id: letter.id, text: str(letter.text, LETTER) } : null;
    const uploaded = written && shows((letter.pdf && letter.pdf.name) || 'cover_letter.pdf') ? written : null;
    const tailored =
      letter && letter.useCv && letter.cv && shows(letter.cv.name)
        ? { name: letter.cv.name, changes: (letter.cvChanges || []).slice(0, 60).map((c) => str(c, 600)) }
        : null;
    const old = was || {};
    // The letters are kept a while, the copy says what went: once found it stays, while the upload still shows it.
    const kept = old.letter && files.some((f) => f.name === old.letter.name) ? old.letter : null;
    const cv = tailored || (old.cv && shows(old.cv.name) ? old.cv : null);
    const name = uploaded ? (letter.pdf && letter.pdf.name) || 'cover_letter.pdf' : '';
    const sent = uploaded ? { ...uploaded, name } : kept;
    const same = typed && written && holds(typed, written.text);
    return {
      letter: typed
        ? { id: same ? written.id : (sent && sent.id) || '', text: typed, name: (sent && sent.name) || '' }
        : sent,
      cv,
      files: [...new Set(files.map((f) => f.name))].filter((n) => n !== (cv || {}).name && n !== (sent || {}).name),
    };
  }

  /** Within its limit: what was written before what was chosen, each in its place. */
  function within(answers) {
    if (answers.length <= ANSWERS) return answers;
    const worth = answers.map((a, i) => ({ i, written: isWritten(a) ? 0 : 1 }));
    const keep = new Set(
      worth
        .sort((x, y) => x.written - y.written || x.i - y.i)
        .slice(0, ANSWERS)
        .map((x) => x.i),
    );
    return answers.filter((a, i) => keep.has(i));
  }

  /** Is it an answer that was written for them, to be read whole (not "None", nor what a past job was, from the CV)? */
  const isWritten = (a) =>
    a.kind === 'essay' && a.by !== 'rules' && !/^(exp|edu)\./.test(a.type || '') && wordsIn(a.value) > 3;

  /**
   * A copy from a tab's steps (lib/sheets.js) and the copy so far (`was`): what goes in it of this application, without
   * whose it is. `drafts`: the saved answers for it, `run`: the AI's run on the page, `job`: the job found for the tab,
   * `letter`: the letter and CV written for it, `sent`: is the last step being sent?
   */
  function build(steps, { drafts = [], run = null, job = null, letter = null, was = null, sent = false } = {}) {
    const ran = [...((run && run.items) || []), ...((run && run.earlier) || [])].filter((i) => i && i.filled !== false);
    const before = stepsOf(was);
    const last = Math.max(0, ...steps.map((s) => s.at || 0));
    const now = steps.map((s) =>
      stepOf(s, { drafts, ran, before: before.flatMap((b) => b.answers), sent: sent && s.at === last }),
    );
    const all = joined(before, now);
    const answers = all.flatMap((s, step) => s.answers.map((a) => ({ ...a, step })));
    const kept = within(answers);
    return {
      v: 1,
      posting: postingOf(job) || (was && was.posting) || null,
      answers: kept,
      steps: all.map(({ key, place, label, at, sent: gone, left, files, letter: typed }) => ({
        key,
        place,
        label,
        at,
        sent: gone,
        left,
        files,
        letter: !!typed,
      })),
      left: all.reduce((n, s) => n + s.left, 0),
      more: answers.length - kept.length,
      ...documentsOf(all, letter, was),
    };
  }

  /**
   * What a page left says of the saved answers: the written answers that are the person's own words now, where the page
   * couldn't tell it as they typed (store.editAnswer()): [{ id?, key, question, value, draft, stale }], `stale` when
   * there is a draft saved that they rewrote. One they wrote from nothing counts where no rule knows the question and it
   * says enough to be drawn on.
   */
  function revisions(steps, { drafts = [], run = null } = {}) {
    const ran = [...((run && run.items) || []), ...((run && run.earlier) || [])].filter((i) => i && i.filled !== false);
    const out = new Map();
    for (const step of [...steps].sort((a, b) => (a.at || 0) - (b.at || 0)))
      for (const { row, saved, run: item, wrote, by } of stepOf(step, { drafts, ran }).mine) {
        if (saved && norm(saved.value) === norm(row.value)) continue; // told already
        if (by === 'ai' || row.type === 'coverLetter') continue;
        if (!wrote && !saved && (row.type || wordsIn(row.value) < OWN_WORDS)) continue;
        const from = saved || item || row;
        const key = saved ? saved.key : keyOf({ question: from.question, section: row.section });
        out.set(key, {
          ...(saved ? { id: saved.entry } : {}),
          key,
          question: from.question,
          value: str(row.value, VALUE).trim(),
          draft: wrote,
          stale: !!saved,
        });
      }
    return [...out.values()];
  }

  /**
   * The copy of an application that was sent again (`at`): where the second only adds to the first (the employer's
   * questionnaire, a page after it), the second; else the first as it was, with what the second said otherwise beside it.
   * What went first is never written over.
   */
  function together(first, next, at) {
    if (!first) return next;
    const said = (a) => `${questionOf(a)}#${norm(a.value)}`;
    const other = (list, than) => list.filter((a) => !than.some((b) => said(b) === said(a)));
    const files = (r) => r.files || [];
    const text = (r) => ((r.letter || {}).text || '').trim();
    const cv = (r) => (r.cv || {}).name || '';
    const lost =
      other(first.answers, next.answers).length ||
      (text(first) && text(first) !== text(next)) ||
      (cv(first) && cv(first) !== cv(next)) ||
      files(first).some((f) => !files(next).includes(f));
    if (!lost) return { ...next, ...(first.later ? { later: first.later } : {}) };
    const more = {
      at,
      answers: other(next.answers, first.answers),
      letter: text(next) && text(next) !== text(first) ? next.letter : null,
      cv: cv(next) && cv(next) !== cv(first) ? next.cv : null,
      files: files(next).filter((f) => !files(first).includes(f)),
    };
    if (!more.answers.length && !more.letter && !more.cv && !more.files.length) return first;
    return { ...first, later: [...(first.later || []), more].slice(-LATER) };
  }

  /* ------------------------------------------------------------ in words */

  /** How a copy names its answers: by the question, and by its section too where the form asked the same in another. */
  function namer(record) {
    const times = new Map();
    for (const a of record.answers) times.set(norm(a.question), (times.get(norm(a.question)) || 0) + 1);
    const twice = (a) => a.section && norm(a.section) !== norm(a.question) && times.get(norm(a.question)) > 1;
    return (a) => (twice(a) ? `${a.section}: ${a.question}` : a.question);
  }

  /** The whole copy as plain text, for Copy all: `name`: the employer and the role, `when`: when it went. */
  function text(record, { name = '', when = '' } = {}) {
    const written = record.answers.filter(isWritten);
    const rest = record.answers.filter((a) => !isWritten(a));
    const { letter, cv, posting, files = [] } = record;
    const part = (title, body) => (body ? `${title}\n\n${body}` : '');
    const line = namer(record);
    const again = ({ at, answers, letter: other, cv: tailored, files: more = [] }) =>
      part(
        `Sent again on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, with:`,
        [
          ...answers.map((a) => (isWritten(a) ? part(a.question, a.value) : `${a.question}: ${a.value}`)),
          part('Cover letter', other && other.text.trim()),
          part('CV: what was changed', tailored && tailored.changes.map((c) => `- ${c}`).join('\n')),
          more.map((f) => `- ${f}`).join('\n'),
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    return [
      [name, when].filter(Boolean).join('\n'),
      ...written.map((a) => part(line(a), a.value)),
      part('Details and choices', rest.map((a) => `${line(a)}: ${a.value}`).join('\n')),
      part('Cover letter', letter && letter.text.trim()),
      part('CV: what was changed', cv && cv.changes.map((c) => `- ${c}`).join('\n')),
      part('Other files', files.map((f) => `- ${f}`).join('\n')),
      ...(record.later || []).map(again),
      part('The job as it was advertised', posting && posting.text),
    ]
      .filter(Boolean)
      .join('\n\n\n');
  }

  /** Everything in it that was sent, to be searched: the questions, the answers, the letter, the files' names. */
  const words = (record) => [record, ...(record.later || [])].map(wordsOf).filter(Boolean).join('\n');
  const wordsOf = (record) =>
    [
      ...record.answers.flatMap((a) => [a.section, a.question, a.value]),
      (record.letter || {}).text,
      (record.cv || {}).name,
      ...(record.files || []),
    ]
      .filter(Boolean)
      .join('\n');

  /**
   * Where a copy says these words: { where, before, hit, after }, the sentence with the most of them in it (`where`: the
   * question it answers, or the letter); null when it says none.
   */
  function find(record, sought) {
    const list = sought.map((w) => String(w).toLowerCase()).filter(Boolean);
    const line = namer(record);
    const places = [
      ...record.answers.map((a) => ({ where: line(a), text: a.value })),
      { where: 'Cover letter', text: (record.letter || {}).text || '' },
      ...record.answers.map((a) => ({ where: a.section, text: a.question })),
      ...record.answers.map((a) => ({ where: '', text: a.section })),
      { where: 'Files', text: [(record.cv || {}).name, ...(record.files || [])].filter(Boolean).join(', ') },
      ...(record.later || []).flatMap((l) => [
        ...l.answers.map((a) => ({ where: `Sent again: ${a.question}`, text: a.value })),
        { where: 'Sent again: cover letter', text: (l.letter || {}).text || '' },
      ]),
    ];
    let best = null;
    for (const { where, text: said } of places)
      for (const sentence of said.match(/[^.!?\n]+[.!?]*/g) || []) {
        const low = sentence.toLowerCase();
        const n = list.filter((w) => low.includes(w)).length;
        if (n && (!best || n > best.n)) best = { n, where, sentence };
      }
    if (!best) return null;
    const low = best.sentence.toLowerCase();
    const word = list.filter((w) => low.includes(w)).sort((a, b) => low.indexOf(a) - low.indexOf(b))[0];
    const at = low.indexOf(word);
    // A sentence too long for a line is cut around the word.
    const from = at > 90 ? best.sentence.lastIndexOf(' ', at - 60) + 1 : 0;
    const to = best.sentence.length - at > 160 ? best.sentence.indexOf(' ', at + 120) : -1;
    return {
      where: best.where,
      before: (from ? '…' : '') + best.sentence.slice(from, at).trimStart(),
      hit: best.sentence.slice(at, at + word.length),
      after: best.sentence.slice(at + word.length, to < 0 ? undefined : to).trimEnd() + (to < 0 ? '' : '…'),
    };
  }

  /* ----------------------------------------------------- kept, as it happens */

  const ASK = {
    title: 'Keep a copy of what you send?',
    text: 'Your answers and letter, what was changed in your CV, and the job’s description if JobToFill read it: in this browser and your backup file, to read before an interview. Never diversity, health, legal or ID answers.',
  };
  const KEPT = 'Kept with this application, and from now on. Read it on the Applications page, under “What you sent”.';
  const KEPT_HERE = 'Copies are kept from now on: look for “What you sent” under the role.';
  const NOT_KEPT = 'No copies are kept. You can switch them on in Settings › Application log.';

  // A page read this long after its application was sent is the form opened again. (One read as it went, and put down a
  // moment after its confirmation, isn't.)
  const AFTER = 60e3;

  /**
   * `readTrail`, `readOpeners` and `knownTabJob` as the background has them (lib/tab-jobs.js), `aiRun(tabId)` the tab's
   * AI run as `jtf:ai-status` gives it, `showToast(tabId, message, opts)`, `area()` session storage.
   */
  function create({ store, knownTabJob, readTrail, readOpeners, aiRun, showToast, area }) {
    let queue = Promise.resolve();
    /** One change at a time: a page left, its confirmation and the person's answer come close together. */
    function turn(fn) {
      const done = queue.then(fn);
      queue = done.catch(() => {});
      return done;
    }

    const copyKey = (id) => `copy:${id}`;

    /**
     * Keep a copy in memory: { at, copy, next, revise }, `copy` before the person has said whether to keep it, `next` one
     * read after the application was sent (it stands only if that is sent too). The oldest make room.
     */
    async function remember(id, entry) {
      const all = Object.entries({ ...(await store.getCopies()), [id]: { ...entry, at: Date.now() } });
      const size = (x) => JSON.stringify(x).length;
      const most = (area().QUOTA_BYTES || Infinity) < MEMORY ? SMALL_MEMORY : MEMORY;
      const list = all.sort((a, b) => b[1].at - a[1].at);
      let used = 0;
      const keep = list.filter(([, c], i) => i < COPIES && (used += size(c)) <= most);
      const gone = list.filter((x) => !keep.includes(x)).map(([key]) => key);
      await store.forgetCopies(gone);
      const mine = keep.find(([key]) => key === id);
      if (mine) await area().set({ [copyKey(id)]: mine[1] });
    }

    /** The saved answers for the application a tab holds, each with the entry it is in. */
    async function draftsFor(where) {
      const list = (await store.getAnswers()).filter((e) => JTF.application.matches(e, where));
      return list.flatMap((e) => (e.items || []).map((i) => ({ ...i, entry: e.id })));
    }

    /** Take the person's own words into their saved answers, or (`keep` false) take away the drafts they rewrote. */
    async function revise(whose, list, keep, trail = []) {
      for (const r of list) {
        if (!keep && !r.stale) continue;
        await store.reviseAnswer(r.id ? { id: r.id } : whose, keep ? r : { ...r, value: null }, trail);
      }
    }

    const failed = (what) => (err) => console.warn(`JobToFill: ${what}:`, err);

    /**
     * A page of an application was left: its copy is made again from every step, and kept, or held in memory while the
     * person hasn't said. Once an application was sent, what is read of its form later waits until that is sent too.
     */
    async function left({ tabId, why, record: sheet }) {
      if (!sheet || !sheet.appId || !(sheet.steps || []).length) return;
      return turn(async () => {
        const settings = await store.getSettings();
        const app = JTF.tracker.keeper(await store.getHistory(), sheet.appId);
        if (settings.logApplications === false || !app) return;
        const { profileId, url } = sheet;
        const [trail, openers] = await Promise.all(
          [readTrail(tabId), readOpeners(tabId)].map((p) => p.catch(() => [])),
        );
        const where = { profileId, tabId, url, openers, trail };
        const [drafts, ai, job, letter] = await Promise.all([
          draftsFor(where),
          Promise.resolve(aiRun(tabId)).catch(() => null),
          knownTabJob(tabId, url, profileId, trail).catch(() => null),
          store.letterFor(where),
        ]);
        const run = ai && ai.run;
        const known = { drafts, run };
        const changed = revisions(sheet.steps, known);
        // Whose saved answers these are, for a written answer that is in none of them yet.
        const whose = {
          profileId,
          url,
          host: hostOf(url),
          tabId,
          company: sheet.company || app.company || '',
          role: sheet.role || app.role || '',
        };
        await revise(whose, settings.keepSent === null ? [] : changed, settings.keepSent, trail);
        if (settings.keepSent === false) return false;
        const held = (await store.getCopies())[app.id] || {};
        const so = held.copy || (settings.keepSent ? await store.getRecord(app.id) : null);
        const sentAt = JTF.tracker.sentAt(app);
        const again = !!sentAt && Math.max(...sheet.steps.map((s) => s.at || 0)) - sentAt > AFTER;
        const was = (again && held.next) || so;
        const copy = {
          id: app.id,
          at: Date.now(),
          sentAt,
          profileId,
          url: str(url, 2000),
          company: str(whose.company, 120),
          role: str(whose.role, 160),
          ...build(sheet.steps, { ...known, job, letter, was, sent: why === 'send' }),
          ...(!again && so && so.later ? { later: so.later } : {}),
        };
        if (!copy.answers.length && !copy.letter && !copy.files.length && !copy.cv) return false;
        if (settings.keepSent) {
          if (again) await remember(app.id, { next: copy });
          else await store.saveRecord(copy);
          return false;
        }
        const revised = (held.revise || []).filter((x) => !changed.some((c) => c.key === x.item.key));
        await remember(app.id, {
          ...held,
          ...(again ? { next: copy } : { copy }),
          revise: [...revised, ...changed.map((item) => ({ whose, item }))],
        });
        // (Its confirmation was seen before this was put down.)
        return !again && !!sentAt && toAsk(app.id);
      })
        .then((ask) => ask && question(tabId))
        .catch(failed('could not keep a copy of this application'));
    }

    /** Is the question to come up for this application: not for one it came up for, nor after three? Noted as asked. */
    async function toAsk(appId) {
      const asked = (await store.getTidy()).copiesAsked || [];
      if (asked.includes(appId) || asked.length >= ASKS) return false;
      await store.setTidy({ copiesAsked: [...asked, appId] });
      return true;
    }

    /** The question, on the page that says the application was sent. Not waited for. */
    function question(tabId) {
      const actions = [
        { id: 'copies-keep', label: 'Keep copies' },
        { id: 'copies-no', label: 'No thanks' },
      ];
      showToast(tabId, `${ASK.title} ${ASK.text}`, { duration: 60000, actions });
    }

    function hostOf(url) {
      try {
        return new URL(url).hostname;
      } catch {
        return '';
      }
    }

    /** An application was sent: its page said so (in `tabId`), or the person did. Its copy says when; asked once if to keep it. */
    async function sent({ tabId, appId }) {
      if (!appId) return;
      const ask = await turn(async () => {
        const settings = await store.getSettings();
        if (settings.logApplications === false || settings.keepSent === false) return false;
        const held = (await store.getCopies())[appId];
        if (settings.keepSent) {
          if (held && held.next) {
            await store.saveRecord(together(await store.getRecord(appId), held.next, Date.now()));
            await store.forgetCopies([appId]);
          }
          await store.stampRecords();
          return false;
        }
        if (!held) return false;
        if (held.next)
          await remember(appId, { ...held, copy: together(held.copy, held.next, Date.now()), next: undefined });
        return tabId != null && toAsk(appId);
      }).catch(failed('could not note when this application was sent'));
      if (ask) question(tabId);
    }

    /** The person's answer: copies are kept from now on, those in memory with them, or none are and those go. */
    async function choose(keep, tabId) {
      const r = await turn(async () => {
        await store.saveSettings({ keepSent: !!keep });
        for (const [id, held] of Object.entries(await store.getCopies())) {
          for (const { whose, item } of held.revise || []) await revise(whose, [item], !!keep);
          if (keep && held.copy) await store.saveRecord(held.copy);
          if (keep && held.next) await remember(id, { next: held.next });
          else await store.forgetCopies([id]);
        }
        return { ok: true, keepSent: !!keep };
      });
      if (tabId != null) showToast(tabId, keep ? KEPT : NOT_KEPT, { duration: 8000 });
      return r;
    }

    /** Delete one application's copy (→ `undo`, to put it back) or, with `all`, every one. */
    async function remove({ id, all }) {
      const undo = all ? null : await store.getRecord(id);
      const removed = await turn(() => store.removeRecords(all ? 'all' : [id]));
      return { ok: true, removed, undo };
    }

    return {
      left,
      sent,
      choose,
      handlers: {
        'jtf:record': async (msg) => ({ record: await store.getRecord(String(msg.id)) }),
        'jtf:record-delete': (msg) => remove({ id: String(msg.id || ''), all: msg.all === true }),
        'jtf:record-put-back': async (msg) => ({ ok: !!(await store.saveRecord(msg.record, { back: true })) }),
        'jtf:record-choose': (msg) => choose(msg.keep === true),
        'jtf:record-stamp': async () => ({ changed: await turn(() => store.stampRecords()) }),
      },
    };
  }

  JTF.record = { create, build, together, revisions, text, words, find, namer, isWritten, ASK, KEPT_HERE, NOT_KEPT };
  if (typeof module === 'object' && module.exports) module.exports = JTF.record;
})(typeof globalThis !== 'undefined' ? globalThis : this);
