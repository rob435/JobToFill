/*
 * JobToFill — what you sent, on Applications: the line under an application's role, the copy in its More, what the search
 * box finds in it, and the question at the top until it is answered (lib/record.js makes the copies). `page`: see
 * tracker.js. A copy is a document to read before an interview, so it is laid out as one; what was only chosen is folded.
 */
import { $, api, download, el, plural } from '../ui/common.js';

const { store, tracker: T, record: R } = globalThis.JTF;
const SEARCH_FROM = 3; // letters typed before what was sent is read for them

const known = new Map(); // the copies read so far, by application: { at (which copy of it), record: null once found gone }
let reading = Promise.resolve(); // what is being read now
const open = new Set(); // what is unfolded: an application's copy (its id), or a part of one (`${id}:${part}`)
const opened = new Set(); // the rows the line under the role opened, to be closed with the copy
let wanted = ''; // the copy just asked for, to be brought into view once it is drawn

const send = (message) => api.runtime.sendMessage(message);
const sentAt = (a) => T.sentAt(a);

/* ---------------------------------------------------------------- read */

const isMissing = (a) => !!a.copy && (known.get(a.id) || {}).at !== a.copy.at;
const recordOf = (a) => (known.get(a.id) || {}).record || null;

/** Read the copies of these applications that aren't read yet, or have changed since; → once all that is asked for is. */
async function readCopies(apps) {
  const missing = apps.filter(isMissing);
  if (missing.length) {
    const asked = missing.map((a) => [a.id, { at: a.copy.at }]);
    for (const [id, entry] of asked) known.set(id, entry);
    reading = Promise.all([
      reading,
      store
        .getRecords(asked.map(([id]) => id))
        .catch(() => ({}))
        .then((got) => {
          for (const [id, entry] of asked) entry.record = got[id] || null;
        }),
    ]);
  }
  await reading;
}

/** The page is about to be drawn: what is open is read first, so that it is drawn with it. */
export async function load(page) {
  const { apps, open: rows } = page.state;
  // One that wasn't there is looked for again: it may have been put back.
  for (const [id, { record }] of [...known])
    if (record === null || !apps.some((a) => a.id === id && a.copy)) known.delete(id);
  await readCopies(searches(page) ? apps : apps.filter((a) => rows.has(a.id)));
  // An email said it was sent, or you took that back: its copy says so too.
  if (apps.some((a) => a.copy && (a.copy.sentAt || 0) !== sentAt(a)))
    send({ type: 'jtf:record-stamp' }).catch(() => {});
}

/* ------------------------------------------------------------ the question */

/** The question, while it isn't answered and there is something to keep a copy of. */
export function render(page) {
  const { settings, apps } = page.state;
  const asks = settings.keepSent == null && settings.logApplications !== false && apps.some((a) => sentAt(a));
  const card = $('#copies');
  card.hidden = !asks;
  card.setAttribute('aria-labelledby', 'copies-title');
  const answer = async (keep) => {
    const r = await send({ type: 'jtf:record-choose', keep }).catch((err) => ({ error: String(err.message || err) }));
    await page.refresh();
    page.note(r && r.error ? `Couldn’t save that: ${r.error}` : keep ? R.KEPT_HERE : R.NOT_KEPT);
  };
  const button = (textContent, keep, className) =>
    el('button', {
      type: 'button',
      className,
      textContent,
      dataset: { key: `copies-${keep ? 'keep' : 'no'}:` },
      onclick: () => answer(keep),
    });
  card.replaceChildren(
    ...(asks
      ? [
          el('h2', { id: 'copies-title', textContent: R.ASK.title }),
          el('p', { textContent: R.ASK.text }),
          el('div', { className: 'row' }, button('Keep copies', true, 'primary'), button('No thanks', false, '')),
        ]
      : []),
  );
  $('#search').placeholder = apps.some((a) => a.copy)
    ? 'Search employers, roles, notes and what you sent'
    : 'Search employers, roles and notes';
}

/* -------------------------------------------------------------- the search */

const soughtIn = (page) => page.state.query.toLowerCase().split(/\s+/).filter(Boolean);
const searches = (page) => page.state.query.length >= SEARCH_FROM;

/** The words of what was sent with application `a`, for the search box: read once three letters are typed. */
export function words(a, page) {
  if (!a.copy || !searches(page)) return '';
  // (All at once, for the first row that is asked about; the others find theirs asked for.)
  if (isMissing(a)) readCopies(page.state.apps).then(() => page.refresh());
  const record = recordOf(a);
  return record ? R.words(record) : '';
}

/** What the entry itself is found by (tracker.js matches()): its employer, role, site, emails and notes. */
function ownWords(a, page) {
  const { company, role } = page.employer(a);
  const events = (a.events || []).flatMap((x) => [x.subject, x.quote, x.from]);
  return [company, role, a.host, a.location, a.notes, ...events].join(' ').toLowerCase();
}

/** The sentence a search found only in what was sent, or null. */
function found(a, page) {
  const record = recordOf(a);
  if (!searches(page) || !record) return null;
  const own = ownWords(a, page);
  const only = soughtIn(page).filter((w) => !own.includes(w));
  const hit = only.length ? R.find(record, only) : null;
  if (!hit) return null;
  return el(
    'p',
    { className: 'found small' },
    hit.where ? el('span', { className: 'muted', textContent: `${hit.where} ` }) : null,
    hit.before,
    el('mark', { textContent: hit.hit }),
    hit.after,
  );
}

/* ----------------------------------------------------------------- the row */

/** The one line under an application's role: what a search found in what was sent, and the way to the whole of it. */
export function link(a, page) {
  if (!a.copy) return null;
  const { open: rows } = page.state;
  const shown = rows.has(a.id) && open.has(a.id);
  const press = () => {
    if (shown) {
      open.delete(a.id);
      if (opened.delete(a.id)) rows.delete(a.id);
    } else {
      if (rows.has(a.id)) opened.delete(a.id);
      else opened.add(a.id);
      open.add(a.id);
      rows.add(a.id);
      wanted = a.id;
    }
    page.refresh();
  };
  return el(
    'div',
    { className: 'copy-link' },
    found(a, page),
    el('button', {
      type: 'button',
      className: 'link small',
      textContent: sentAt(a) ? 'What you sent' : 'What’s in it so far',
      dataset: { key: `copy:${a.id}` },
      attrs: {
        'aria-expanded': String(shown),
        'aria-label': `${sentAt(a) ? 'What you sent' : 'What’s in it so far'}: ${page.named(a)}`,
        ...(shown ? { 'aria-controls': `copy-${a.id}` } : {}),
      },
      onclick: press,
    }),
  );
}

/** Open the copy kept with an application, where there is one, when its row is drawn (tracker.js showOne). */
export const unfold = (id) => open.add(id);

/* ---------------------------------------------------------------- the copy */

/** “3 Dec, 23:41”: with the time only where a page said it went, or for when the form was last read. */
function whenText(a, record, page) {
  const at = sentAt(a);
  const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (!at) return `as of ${page.dateText(record.at)}, ${clock(record.at)}`;
  const told = (a.events || []).some((e) => e.kind === 'sent' && e.from !== 'you' && !e.ignored && e.at === at);
  return told ? `${page.dateText(at)}, ${clock(at)}` : page.dateText(at);
}

const WHOSE = { you: 'your words', edited: 'your words', ai: 'AI, unchanged', page: 'from the page' };

/** Text as it was written, its lines kept. */
const prose = (text) => el('div', { className: 'prose', textContent: text });

const note = (text) => el('p', { className: 'muted small', textContent: text });

/** An answer that was written: the question, whose words it is, the answer, and what was doubted of it. */
function answer(a, question, sent) {
  return el(
    'article',
    {},
    el(
      'header',
      {},
      el('h3', { textContent: question }),
      el('span', { className: 'whose muted small', textContent: WHOSE[a.by] || '' }),
    ),
    prose(a.value),
    a.cut
      ? el('p', { className: 'muted small', textContent: 'Its first 6,000 characters: a copy holds no more.' })
      : null,
    a.doubt
      ? el('p', {
          className: 'doubt small',
          textContent: `${sent ? 'You sent this with a doubt' : 'There is a doubt about this'}: ${a.doubt.replace(/^C/, 'c')}`,
        })
      : null,
  );
}

/** A folded part of the copy: its name, and what it holds once it is opened. */
function part(id, name, title, ...body) {
  const key = `${id}:${name}`;
  const box = el(
    'details',
    { className: 'part', open: open.has(key) },
    el('summary', { textContent: title, dataset: { key: `${name}:${id}` } }),
    ...body,
  );
  box.addEventListener('toggle', () => (box.open ? open.add(key) : open.delete(key)));
  return box;
}

/** What was chosen or copied in from your profile: a line each, under the headings the form had. */
function choices(list) {
  const groups = [];
  for (const a of list) {
    if (!groups.length || groups.at(-1).section !== a.section) groups.push({ section: a.section, answers: [] });
    groups.at(-1).answers.push(a);
  }
  const row = (a) =>
    el(
      'div',
      {},
      el('dt', { textContent: a.question }),
      el('dd', {}, a.value, a.by === 'ai' ? el('span', { className: 'muted small', textContent: ' (AI)' }) : null),
    );
  return groups.flatMap(({ section, answers }) => [
    section ? el('h4', { textContent: section }) : null,
    el('dl', {}, answers.map(row)),
  ]);
}

const NOT_KEPT =
  'Diversity, health, legal and ID answers, declarations, your street address, your date of birth and other people’s details never are.';

/** What was changed in the CV that went with it. */
const cvPart = (cv) => [
  cv.changes.length
    ? el(
        'ul',
        {},
        cv.changes.map((c) => el('li', { textContent: c })),
      )
    : note('Its changes weren’t noted.'),
  note(cv.name),
];

/** Sent once more: what it said that the first, which the copy is of, didn't. */
const sentAgain = (a, page) => (again, i) =>
  part(
    a.id,
    `later${i}`,
    `Sent again on ${page.dateText(again.at)}: what was different`,
    ...again.answers.filter(R.isWritten).map((x) => answer(x, x.question, true)),
    ...choices(again.answers.filter((x) => !R.isWritten(x))),
    again.letter ? el('h4', { textContent: 'Cover letter' }) : null,
    again.letter ? prose(again.letter.text.trim()) : null,
    again.cv ? el('h4', { textContent: 'CV: what was changed' }) : null,
    ...(again.cv ? cvPart(again.cv) : []),
    (again.files || []).length ? note(`Also sent: ${again.files.join(', ')}`) : null,
  );

/** What of the answers isn't in the copy, and why. */
const missing = (record) =>
  [
    record.left ? `${plural(record.left, 'more answer')} not kept. ${NOT_KEPT}` : '',
    record.more ? `${plural(record.more, 'more answer')} left out: a copy holds 80.` : '',
  ].filter(Boolean);

/** “34 answers · letter · tailored CV” */
const holds = (record) =>
  [plural(record.answers.length, 'answer'), record.letter && 'letter', record.cv && 'tailored CV'].filter(Boolean);

/**
 * Save the letter that was sent: its PDF while the letter is still among yours as it went, else its text, and that is
 * said.
 */
async function saveLetter({ letter }, page) {
  const stored = [...(await store.getLetters()), ...(await store.getOldLetters())].find((l) => l.id === letter.id);
  const flat = (text) =>
    String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  const same = stored && flat(stored.text) === flat(letter.text);
  const pdf = same ? await send({ type: 'jtf:letter-pdf', id: letter.id }).catch(() => null) : null;
  if (pdf && pdf.dataUrl) return download(await (await fetch(pdf.dataUrl)).blob(), pdf.name);
  const name = (letter.name || 'cover_letter.pdf').replace(/\.\w+$/, '') + '.txt';
  download(new Blob([letter.text], { type: 'text/plain;charset=utf-8' }), name);
  return page.note('Downloaded as text: there is no PDF kept of the letter as it was sent.');
}

/** Copy all, Download the letter and Delete this copy. */
function actions(a, record, page) {
  const button = (name, textContent, onclick, className = 'small') =>
    el('button', { type: 'button', className, textContent, dataset: { key: `${name}:${a.id}` }, onclick });
  const copy = async () => {
    const at = sentAt(a);
    const when = `${at ? 'Sent' : 'Not sent yet,'} ${whenText(a, record, page)}`;
    const done = await navigator.clipboard.writeText(R.text(record, { name: page.named(a), when })).then(
      () => true,
      () => false,
    );
    page.note(done ? 'Copied.' : 'Couldn’t copy it: the browser didn’t allow it.');
  };
  const remove = async () => {
    const r = await send({ type: 'jtf:record-delete', id: a.id }).catch((err) => ({
      error: String(err.message || err),
    }));
    await page.refresh();
    if (r && r.error) return page.note(`Couldn’t delete it: ${r.error}`);
    return page.note(`Deleted the copy kept with ${page.firm(a)}.`, async () => {
      await send({ type: 'jtf:record-put-back', record: r.undo });
      await page.refresh();
    });
  };
  return el(
    'div',
    { className: 'row' },
    button('copy-all', 'Copy all', copy),
    record.letter ? button('letter-file', 'Download the letter', () => saveLetter(record, page)) : null,
    button('copy-delete', 'Delete this copy', remove, 'link small'),
  );
}

/** What a row's More shows of what was sent, or null. */
export function detail(a, page) {
  if (!a.copy) return null;
  const record = recordOf(a);
  const box = el('details', { className: 'copy', id: `copy-${a.id}`, open: open.has(a.id) });
  const title = sentAt(a) ? 'What you sent' : 'What’s in it so far';
  const summary = (text) =>
    el(
      'summary',
      { dataset: { key: `copy-title:${a.id}` } },
      el('strong', { textContent: title }),
      ' ',
      el('span', { className: 'muted small', textContent: text }),
    );
  box.addEventListener('toggle', () => (box.open ? open.add(a.id) : open.delete(a.id)));
  if (!record) {
    // More was just pressed: it is read, and drawn in its place. (Gone since: the page is about to say so itself.)
    box.append(summary(plural(a.copy.answers, 'answer')));
    readCopies([a]).then(() => recordOf(a) && box.isConnected && box.replaceWith(detail(a, page)));
    return box;
  }
  if (wanted === a.id) {
    wanted = '';
    requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest' }));
  }
  const { letter, cv, posting, files = [] } = record;
  const name = R.namer(record);
  const written = record.answers.filter(R.isWritten);
  const rest = record.answers.filter((x) => !R.isWritten(x));
  const link = posting && /^https?:/.test(posting.url || '') ? posting.url : '';
  box.append(
    summary([whenText(a, record, page), ...holds(record)].join(' · ')),
    el(
      'div',
      { className: 'copy-body' },
      ...written.map((x) => answer(x, name(x), !!sentAt(a))),
      rest.length ? part(a.id, 'choices', `Details and choices (${rest.length})`, ...choices(rest)) : null,
      letter ? part(a.id, 'letter', 'Cover letter', prose(letter.text.trim())) : null,
      cv ? part(a.id, 'cv', 'CV: what was changed', ...cvPart(cv)) : null,
      ...(record.later || []).map(sentAgain(a, page)),
      posting && posting.text
        ? part(
            a.id,
            'posting',
            'The job as it was advertised',
            prose(posting.text),
            link
              ? el('a', {
                  className: 'small',
                  href: link,
                  target: '_blank',
                  rel: 'noopener',
                  textContent: 'Where it was advertised',
                })
              : null,
          )
        : null,
      record.shortened ? note('The job’s description was let go to make room for newer copies.') : null,
      files.length ? note(`${sentAt(a) ? 'Also sent' : 'Also attached'}: ${files.join(', ')}`) : null,
      ...missing(record).map(note),
      actions(a, record, page),
    ),
  );
  return box;
}
