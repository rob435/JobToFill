/*
 * JobToFill — what the panel says of each question on the page, decided without a page: which group it is in, why it is
 * empty, whose answer it holds and what the AI's run said of that answer. panel.js draws what this gives.
 */
const { util } = globalThis.JTF;

const same = (a, b) => util.normalize(a) === util.normalize(b);
const LONG = 80; // characters: an answer longer than this is writing, to be read before it goes

// Reasons an empty box is yours to settle though nothing says you must: JobToFill had an answer, and couldn't leave it
// there. (One your profile has nothing for, a "Middle name", isn't one: it is listed with what is optional.)
const YOURS = new Set([
  'choice',
  'whose',
  'sending',
  'grade',
  'nomatch',
  'digits',
  'untrue',
  'fill',
  'rules',
  'upload',
  'emptied',
  'swept',
  'lost',
]);
/** A letter the page doesn't ask for: one that couldn't be written, or may be another job's, is still one to leave out. */
const spare = (row) => !row.required && /^(choice|whose)$/.test(row.why) && /coverLetter$/.test(row.type || '');

// A message that only says a box must hold something: old news once it does.
const ONLY_REQUIRED =
  /^(error:?\s*)?(this (field|question) is )?(required|mandatory)\b.{0,20}$|^please (fill in|complete|answer) this (field|question)\.?$|^(this field )?can(not|’t|'t) be (blank|empty)\.?$/i;

/** Does a run's item (or a line of what it left, cut with …) ask what this row asks, its section first or not? */
function asks(question, row) {
  const q = String(question || '');
  const cut = q.endsWith('…') ? util.normalize(q.slice(0, -1)) : '';
  const own = [row.question, ...(row.section ? [`${row.section}: ${row.question}`] : [])];
  return own.some((t) => same(q, t) || (cut.length > 30 && util.normalize(t).startsWith(cut)));
}

/** The one thing in `list` said of this row, or null: none, or more than one row it could be about. */
function about(row, list, rows) {
  const hits = (list || []).filter((x) => asks(x.question, row));
  const twins = rows.filter((r) => hits.some((x) => asks(x.question, r)));
  return hits.length && twins.length === 1 ? hits[0] : null;
}

const text = (value) => (Array.isArray(value) ? value.join(', ') : String(value == null ? '' : value));

/** An answer the box still holds as the AI wrote it: the page may have tidied its spaces or cut it at its limit. */
function holds(row, item) {
  const now = util.normalize(row.value);
  const wrote = util.normalize(text(item.value));
  return now === wrote || (now.length > LONG && wrote.startsWith(now));
}

/**
 * The AI's own item for the answer a row holds: what it rests on and the doubts about it. The question and the value
 * both match, and no other row's do; of a private row only that its answer was doubted.
 */
export function itemOf(row, run, rows) {
  if (!run || row.state !== 'filled' || row.by !== 'ai') return null;
  const items = [...(run.items || []), ...(run.earlier || [])].filter(
    (i) => i.filled !== false && asks(i.question, row),
  );
  if (row.hidden) {
    const doubted = items.length === 1 && items[0].warnings && items[0].warnings.length;
    return doubted ? { warnings: ['check this one on the page'], evidence: [] } : null;
  }
  const hit = items.find((i) => holds(row, i));
  const twins = hit ? rows.filter((r) => asks(hit.question, r) && r.by === 'ai' && !r.hidden && holds(r, hit)) : [];
  return twins.length === 1 ? hit : null;
}

const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/** Why a row is still yours, in words: what the page says of it, what the check or the AI said, else its own reason. */
function because(row, { left, skipped }, rows) {
  if (row.said && !(row.state === 'empty' && ONLY_REQUIRED.test(row.said)))
    return row.said === 'marked invalid' ? 'The page marks this as wrong.' : `The page says: “${row.said}”`;
  if (row.kind === 'file' && row.why === 'missing')
    return 'You have no file saved for it: add one in Settings › Documents, or choose it on the page.';
  const check = about(row, left, rows);
  if (check && check.why) return `${capital(check.why)}.`;
  const gone = row.why === 'unknown' || !row.why ? about(row, skipped, rows) : null;
  if (gone && gone.reason) return `The AI left it to you: ${gone.reason.replace(/\.$/, '')}.`;
  return row.whyWords ? `${capital(row.whyWords)}.` : row.required ? 'Still empty.' : '';
}

/** Will the AI be asked this when you press Fill: a question no fill has been at, that no rule knows and nothing keeps back? */
const forAi = (row) => !row.outcome && row.why === 'unknown' && !row.about && !row.hidden && row.kind !== 'file';

/**
 * Every row in one group: { needs, optional, waiting, read, filled }, each a list of { row, why, item, seen }.
 *   needs     yours to settle: required and empty, complained of by the page, or an answer that couldn't go in
 *   optional  empty, and nothing asks for it
 *   waiting   empty until Fill this page is pressed: your profile has it, or (`ai`) the AI is asked
 *   read      what the AI wrote, and whatever it wasn't sure of, until you have opened it (`seen`: row id -> the value)
 *   filled    the rest
 * `run` is the tab's AI run, `check` its last fill's check, whose reasons for what is left are the exact ones.
 */
export function groups(view, run, { check = null, ai = false, seen = new Map() } = {}) {
  const out = { needs: [], optional: [], waiting: [], read: [], filled: [] };
  const rows = (view && view.rows) || [];
  const said = { left: check && check.left, skipped: run && run.skipped };
  for (const row of rows) {
    const full = row.state === 'filled';
    const item = itemOf(row, run, rows);
    const doubts = !!item && !!item.warnings && item.warnings.length > 0;
    const put = (group, more) => out[group].push({ row, item, why: '', seen: false, ...more });
    if (row.said && !(full && ONLY_REQUIRED.test(row.said))) put('needs', { why: because(row, said, rows) });
    else if (full) {
      const written = row.by === 'ai' && !row.hidden && (row.kind === 'textarea' || row.value.length > LONG);
      const opened = seen.get(row.id) === row.value;
      if ((written || doubts) && !opened) put('read');
      else put('filled', { seen: opened && (written || doubts) });
    } else if (row.fills || (ai && forAi(row))) put('waiting');
    else if (row.required || (YOURS.has(row.why) && !spare(row))) put('needs', { why: because(row, said, rows) });
    else put('optional', { why: because(row, said, rows) });
  }
  return out;
}

/** Did a run stop over something no row says: the form gone, another page, a folded section (“2. Your address”)? */
function beyond(run, view) {
  if (!run || run.state !== 'stopped' || !run.left) return false;
  return !run.left.length || run.left.some((x) => !((view && view.rows) || []).some((r) => asks(x.question, r)));
}

/** What the panel says when nothing is left for you: only of what it could read, and nothing before or during a fill. */
export function verdict(view, g, check = null) {
  if (!view.rows.length || view.busy || g.needs.length || g.waiting.length || beyond(check, view)) return '';
  return view.unread || view.more ? 'Nothing left on what could be read.' : 'Nothing on this page needs you.';
}

/** Who put in what a row holds, or will. */
export const WHO = { rules: 'your profile', ai: 'AI', you: 'you', page: 'the page' };
const MADE = { 'file.resume': 'your CV, tailored for this job', default: 'written for this job' };
/** The same of a row: a tailored CV isn't your profile's. `by`: who, where the row itself doesn't say. */
export const whose = (row, by = row.by) => (row.made && by !== 'you' ? MADE[row.type] || MADE.default : WHO[by] || '');

/** What a row holds, as it may be shown: a private answer and a password only as answered. */
export function shown(row) {
  if (row.hidden === 'secret') return 'Filled, never shown';
  if (row.hidden) return 'Answered, not shown here';
  return row.kind === 'file' ? row.files.join(', ') : row.value;
}

/** What Fill this page will put in an empty row. */
export function coming(row) {
  if (!row.fills) return 'The AI answers it from your CV and the job';
  if (row.kind === 'file')
    return !row.made ? 'Your saved file' : row.type === 'file.resume' ? 'Your tailored CV' : 'Your cover letter';
  return row.expected || 'Your answer, not shown here';
}

/** What is doubted of an answer, in one line: “Check this is true: “I led a team of 40” · Shortened to fit the limit”. */
export const doubtsOf = (item) => ((item && item.warnings) || []).map(capital).join(' · ');

/** An answer in pieces, the words a doubt quotes told from the rest: [{ text, doubted }]. */
export function pieces(value, item) {
  const quoted = ((item && item.warnings) || []).flatMap((w) => [...w.matchAll(/“([^”]{8,})”/g)].map((m) => m[1]));
  const spans = quoted.map((q) => [value.indexOf(q), q.length]).filter(([at]) => at >= 0);
  const out = [];
  let from = 0;
  for (const [at, length] of spans.sort((a, b) => a[0] - b[0])) {
    if (at < from) continue; // inside the one before
    out.push({ text: value.slice(from, at), doubted: false }, { text: value.slice(at, at + length), doubted: true });
    from = at + length;
  }
  return [...out, { text: value.slice(from), doubted: false }].filter((p) => p.text);
}

/** The words of yours an answer rests on, as quotes. */
export function restsOn(item) {
  const quotes = ((item && item.evidence) || []).filter((e) => e.from === 'material' && e.quote);
  return quotes.slice(0, 4).map((e) => e.quote);
}

/** Rows whose question another row asks too ("School" twice): each says its section. */
export function twice(rows) {
  const count = new Map();
  for (const r of rows) count.set(util.normalize(r.question), (count.get(util.normalize(r.question)) || 0) + 1);
  return new Set(rows.filter((r) => count.get(util.normalize(r.question)) > 1).map((r) => r.id));
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

/** “Two parts of this page couldn’t be read.”, '' for none. */
export const unreadLine = (n) =>
  n ? `${NUMBERS[n] || n} ${n === 1 ? 'part' : 'parts'} of this page couldn’t be read.` : '';

/* ------------------------------------------------------------ the live line */

/**
 * The one line about what is being done, or what came of it: { text, stop, tone, url, key } or null. `stop` is the
 * message that stops it; `key` names an ended run's line, so one you closed stays closed.
 */
export function liveLine({ filling, busy, run, ai, notice, view }) {
  const auto = run && run.kind === 'auto' ? run : null;
  const at = auto && auto.total ? `, step ${auto.step} of ${auto.total}` : '';
  if (auto && auto.state === 'running')
    return { text: `Apply for me${at}: ${auto.message || 'starting…'}`, stop: 'jtf:run-stop', busy: true };
  if (ai && ai.status === 'running') {
    const n = ai.asked;
    const text = n ? `The AI is answering ${n} ${n === 1 ? 'question' : 'questions'}…` : 'The AI is reading the job…';
    return { text, stop: 'jtf:ai-stop', busy: true };
  }
  if (filling || busy) return { text: 'Filling in your details…', busy: true };
  if (run && run.state === 'running')
    return { text: capital(run.message || 'starting…'), stop: 'jtf:run-stop', busy: true };
  if (notice) return { tone: 'bad', ...notice, key: notice.key || notice.text };
  const from = (x) => x.finishedAt || x.startedAt || 0;
  if (ai && ai.status === 'error' && ai.error && ai.code !== 'stopped' && !/^stopped\.?$/i.test(ai.error))
    return {
      text: `AI answers: ${ai.error}`,
      tone: 'bad',
      url: ai.url || '',
      code: ai.code || '',
      key: `ai${from(ai)}`,
    };
  // What a plain fill left is the list below, not a line above it.
  if (run && (run.state === 'error' || auto || beyond(run, view)) && run.message)
    return {
      text: `${auto ? 'Apply for me: ' : ''}${run.message}`,
      tone: run.state === 'error' ? 'bad' : '',
      url: run.url || '',
      key: `run${from(run)}`,
    };
  return null;
}
