/* JobToFill — the letter studio's answer to "says who?" (ES module): what each paragraph of a letter rests on, where the
 * CV shows what the job asks for, and each change to the CV with its old and new wording. */
import { el, plural } from '../ui/common.js';

const { util } = globalThis.JTF;

/* --------------------------------------------------------------- letter */

/** How much of the shorter text's words the other has too, 0 to 1. */
function alike(a, b) {
  const [x, y] = [new Set(util.tokens(a)), new Set(util.tokens(b))];
  return [...x].filter((t) => y.has(t)).length / Math.max(1, Math.min(x.size, y.size));
}

/**
 * What a letter's paragraphs rest on, each with its words as they were written, so that it stays with its paragraph
 * whatever is edited around it: [{ text, evidence: [{ quote, from }], unfound: [the quotes that aren't there] }]. Null
 * when the model named nothing (one that ignores the question).
 */
export function whyOf(letter, unfound = []) {
  const { paragraphs = [], evidence = [] } = letter;
  if (evidence.length !== paragraphs.length || !(unfound.length || evidence.some((e) => e.length))) return null;
  return paragraphs.map((text, i) => ({
    text,
    evidence: evidence[i],
    unfound: unfound.filter((m) => m.paragraph === i + 1),
  }));
}

/** The paragraphs as they are now, each with what it rested on: [{ text, why (null: the person's own), edited }]. */
export function whyNow(why, paragraphs) {
  const left = [...(why || [])];
  const take = (find) => {
    const i = left.findIndex(find);
    return i < 0 ? null : left.splice(i, 1)[0];
  };
  const same = paragraphs.map((text) => take((w) => w.text === text));
  return paragraphs.map((text, i) => {
    if (same[i]) return { text, why: same[i], edited: false };
    const best = Math.max(0, ...left.map((w) => alike(w.text, text)));
    return { text, why: best >= 0.5 ? take((w) => alike(w.text, text) === best) : null, edited: true };
  });
}

/** The doubts a letter still carries: paragraphs left as they were written that rest on a quote found nowhere. */
export const whyDoubts = (now) =>
  now.flatMap(({ why, edited }, i) => (why && !edited ? why.unfound.map((m) => ({ ...m, paragraph: i + 1 })) : []));

/** A paragraph's first words, to know it by: “I’m applying for the summer internship because…”. */
function opening(text, words = 9) {
  const all = text.split(/\s+/);
  return `“${all.slice(0, words).join(' ')}${all.length > words ? '…' : ''}”`;
}

/** Quotes under who said them ("You", "The job"). */
const quoted = (label, quotes) =>
  quotes.length
    ? el(
        'div',
        { className: 'why-row' },
        el('span', { className: 'why-who', textContent: label }),
        el(
          'span',
          {},
          quotes.map((q) => el('q', { textContent: q })),
        ),
      )
    : null;

const note = (textContent, className = 'muted') => el('p', { className, textContent });

/** What one paragraph rests on. */
function paragraphWhy({ why, edited }) {
  if (!why) return [note('Your own words: nothing was looked up for it.')];
  const from = (who) => why.evidence.filter((e) => e.from === who).map((e) => e.quote);
  return [
    edited ? note('You’ve changed this one. As it was written, it rested on:') : null,
    quoted('You', from('material')),
    quoted('The job', from('posting')),
    ...(edited ? [] : why.unfound).map((m) =>
      note(
        `It ${why.evidence.length ? 'also ' : ''}rests on “${m.quote}”, which isn’t in ${m.from === 'posting' ? 'the job’s description' : 'your material'}. Check it, or take it out.`,
        'warn-text',
      ),
    ),
    why.evidence.length || why.unfound.length
      ? null
      : note('No quote was given for this one: check anything it says about you.'),
  ];
}

/** The whole letter, paragraph by paragraph; `show(i)` brings a paragraph up in the letter. */
export function letterWhy(now, show) {
  return el(
    'ol',
    { className: 'why-list' },
    now.map((p, i) =>
      el(
        'li',
        {},
        el('button', {
          type: 'button',
          className: 'link why-start',
          title: 'Show it in the letter',
          textContent: opening(p.text),
          onclick: () => show(i),
        }),
        paragraphWhy(p),
      ),
    ),
  );
}

/* ------------------------------------------------------------------- CV */

/** "What they want" matched to where the CV shows it, then what it doesn't show: null with nothing matched. */
export function cvNeeds({ matches = [], gaps = [] }) {
  if (!matches.length) return null;
  return {
    title: `What they want, and where your CV shows it: ${matches.length} shown${gaps.length ? `, ${gaps.length} not` : ''}`,
    body: [
      el(
        'ul',
        { className: 'needs' },
        matches.map((m) =>
          el(
            'li',
            {},
            el('span', { className: 'need', textContent: m.need }),
            el(
              'span',
              { className: 'proof' },
              m.entry ? el('b', { textContent: m.entry }) : null,
              el('q', { textContent: m.quote }),
            ),
          ),
        ),
        gaps.map((need) =>
          el(
            'li',
            { className: 'gap' },
            el('span', { className: 'need', textContent: need }),
            el('span', { className: 'proof', textContent: 'No line of your CV shows it' }),
          ),
        ),
      ),
      gaps.length
        ? note(
            `They call ${gaps.length === 1 ? 'this one' : 'these'} essential. If your CV leaves out something you have, add it there or in Settings › Your story and tailor again; if you don’t have it, expect to be asked.`,
          )
        : null,
    ].filter(Boolean),
  };
}

/**
 * Two wordings compared word by word: each as [{ text, changed }]. Null when little is shared, where marking nearly
 * every word would say less than the two lines do.
 */
export function wordDiff(before, after) {
  const [a, b] = [before.split(/\s+/), after.split(/\s+/)];
  const same = (i, j) => a[i].replace(/[,.;:]+$/, '') === b[j].replace(/[,.;:]+$/, '');
  if (a.length * b.length > 40000) return null;
  // The longest run of words both keep in order: common[i][j] is its length from a[i] and b[j] on.
  const common = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i][j] = same(i, j) ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  if (common[0][0] < Math.min(a.length, b.length) * 0.4) return null;
  const out = { before: [], after: [] };
  const push = (list, word, changed) => {
    const last = list[list.length - 1];
    if (last && last.changed === changed) last.text += ` ${word}`;
    else list.push({ text: word, changed });
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && same(i, j)) {
      push(out.before, a[i++], false);
      push(out.after, b[j++], false);
    } else if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) push(out.before, a[i++], true);
    else push(out.after, b[j++], true);
  }
  return out;
}

/** One wording, with the words that changed marked. */
const wording = (label, text, parts, tag) =>
  el(
    'div',
    { className: `wording ${tag}` },
    el('span', { className: 'why-who', textContent: label }),
    el(
      'span',
      {},
      parts ? parts.flatMap((p, i) => [i ? ' ' : null, p.changed ? el(tag, { textContent: p.text }) : p.text]) : text,
    ),
  );

/** What one change did, in its old and new wording. */
function changeView(c) {
  if (c.what) return [note(c.what, '')];
  if (c.order) return [note(`Now in this order: ${c.order}`, '')];
  if (c.first) return [note(`Moved to the top: “${c.first}”`, '')];
  const parts = c.before && c.after ? wordDiff(c.before, c.after) : null;
  return [
    c.before ? wording(c.after ? 'Before' : 'Left out', c.before, parts && parts.before, 'del') : null,
    c.after ? wording(c.before ? 'After' : 'Added', c.after, parts && parts.after, 'ins') : null,
  ];
}

/** Every change to the CV, under the entry it is in. */
export function cvChanges(changes) {
  const groups = [];
  for (const c of changes) {
    const last = groups[groups.length - 1];
    if (last && last.where === (c.where || '')) last.list.push(c);
    else groups.push({ where: c.where || '', list: [c] });
  }
  return {
    title: changes.length ? `What changed: ${plural(changes.length, 'change')}` : 'What changed: nothing',
    body: groups.map((g) =>
      el(
        'section',
        {},
        g.where ? el('h3', { textContent: g.where }) : null,
        el(
          'ul',
          { className: 'changes' },
          // (A bullet reworded and moved up is two changes with one reason.)
          g.list.map((c, i) =>
            el('li', {}, changeView(c), c.why && c.why !== g.list[i - 1]?.why ? note(`Why: ${c.why}`) : null),
          ),
        ),
      ),
    ),
  };
}
