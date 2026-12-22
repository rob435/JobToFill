/*
 * JobToFill — one written answer changed beside the page: typed over by hand, or said differently by the AI, seen, and
 * taken or left. The page's box is written once, when "Use this" or "Put it in the form" is pressed. The rewriting is
 * the background's (lib/rework.js); this draws it in the row it is about.
 */
import { api, el, NOT_ASKED, NOT_SETTINGS, plural, requestAiConsent, tell } from '../ui/common.js';
import { pieces, restsOn } from './groups.js';

const { rework, util } = globalThis.JTF;

const PAUSE = 300; // ms after the last key before what is typed is checked
const TALL = 340; // px: a longer answer scrolls in its box

const same = (a, b) => util.normalize(a) === util.normalize(b);
const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());
const press = (textContent, onclick, className = 'small') =>
  el('button', { type: 'button', className, textContent, onclick });
const bare = (w) => w.replace(/^check this is true:\s*/i, '');
const line = (className, ...words) => el('p', { className }, ...words);

/** Can this row's answer be changed here? `tooLong`: it could, were it shorter. */
export const { reworkable, tooLong } = rework;

// What was typed, or written anew, and not put in, for a row closed meanwhile: `${tab}:${row}` -> { text, base, made }.
const unsaved = new Map();
// A tab's last word on whether the AI can be asked, so its buttons don't come in late the second time.
const asked = new Map();

const toSettings = (section) => () => api.tabs.create({ url: api.runtime.getURL(`options/options.html#${section}`) });
const aiSettings = () => press('Settings › Cover letters & AI', toSettings('letters'), 'link');
const story = () => press('Settings › Your story', toSettings('story'), 'link');

/**
 * Open the editor for `row` in `host` (its slot). `ctx`: see panel.js. Returns close(), with close.update(row) for the row
 * as it was read again (null: it is no longer on the page) and close.held(): is there something here worth keeping?
 */
export function openRework(host, row, ctx) {
  const { tabId } = ctx;
  const key = `${tabId}:${row.id}`;
  const kept = unsaved.get(key);
  const st = {
    row,
    base: kept ? kept.base : row.value, // what the page's box holds, as last seen here
    text: kept ? kept.text : row.value,
    phase: kept && kept.made ? 'new' : 'edit', // 'edit' | 'writing' | 'new'
    can: asked.get(tabId) || null, // may the AI be asked: { ok } or { code, reason, error }; null until it is known
    check: null, // what a typed answer is checked with
    drafts: row.by === 'ai' ? [row.value] : [], // what the AI wrote here
    doubts: [], // what was doubted of the answer in the box
    said: [], // what the checks say of what is typed
    made: kept ? kept.made : null, // the new version: { value, warnings, evidence, ask, words }
    note: null, // { kind, … }: what came of the last press
    putting: false,
    gone: false,
    wrote: { at: 0, over: '' }, // when it last put an answer in, and over which
  };
  let turn = 0; // which press a reply belongs to
  let closed = false;
  let port = null;
  let timer = 0;

  const dirty = () => st.text.trim() !== st.base.trim();
  const send = (message) => ctx.send({ tabId, frameId: st.row.frameId, id: st.row.id, ...message });

  // The keyboard goes with what it was pressed for, unless you have gone on to something else meanwhile.
  const has = () => all.contains(document.activeElement) || document.activeElement === document.body;

  /* ------------------------------------------------------------ the pieces */

  const box = el('textarea', {
    className: 'rw-box',
    value: st.text,
    attrs: { 'aria-label': `Your answer: ${row.question}` },
  });
  const count = line('rw-count');
  const said = el('div', { className: 'rw-said', attrs: { role: 'status' } });
  const put = press('Put it in the form', () => use(box.value), 'small primary');
  const back = press('Undo my changes', () => take(st.base), 'link');
  const puts = el(
    'div',
    { className: 'rw-row' },
    put,
    el('span', { className: 'help', textContent: 'Not in the form yet' }),
    back,
  );
  const shorter = press('Shorter', () => ask('shorter'));
  const example = press('Another example', () => ask('example'));
  const unproven = press('Take out what I can’t prove', () => ask('unproven', doubted().map(bare).join('; ')));
  const aims = line('help');
  const words = el('input', {
    type: 'text',
    maxLength: rework.LINE,
    placeholder: 'Or say what should change',
    autocomplete: 'off',
    attrs: { 'aria-label': 'What should change' },
  });
  const rewrite = el('button', { type: 'submit', className: 'small', textContent: 'Rewrite' });
  const own = el(
    'form',
    {
      className: 'rw-line',
      onsubmit: (e) => {
        e.preventDefault();
        if (words.value.trim()) ask('', words.value.trim());
        else words.focus();
      },
    },
    words,
    rewrite,
  );
  const asks = el(
    'div',
    { className: 'rw-asks' },
    el('div', { className: 'rw-row' }, shorter, example, unproven),
    aims,
    own,
  );
  const off = line('help');
  const halt = press('Stop', stop);
  const busy = el(
    'div',
    { className: 'rw-busy', attrs: { role: 'status' } },
    el('span', { textContent: 'Rewriting…' }),
    halt,
  );
  const edit = el('div', { className: 'rw-edit' }, box, count, said, puts, busy, asks, off);
  const fresh = el('div', { className: 'rw-new' });
  const note = el('div', { className: 'rw-note', attrs: { role: 'status' } });
  const all = el('div', { className: 'rework' }, edit, fresh, note);

  /* ----------------------------------------------------------- drawing it */

  /** The doubts about the answer in the box: those it came with while it stands, else what the checks say now. */
  const doubted = () => (dirty() ? st.said : st.doubts).filter(rework.isDoubt);

  const lengthOf = (text) => rework.measure(st.row, text);
  function drawCount(node, text) {
    const m = lengthOf(text);
    node.textContent = m.text;
    node.classList.toggle('warn', m.over || m.under);
  }

  const doubt = (w) => line('rw-doubt', capital(w.replace(/\.$/, '')));

  function grow() {
    box.style.height = 'auto';
    if (box.scrollHeight) box.style.height = `${Math.min(box.scrollHeight + 2, TALL)}px`;
  }

  function draw() {
    const writing = st.phase === 'writing';
    const changed = dirty();
    edit.hidden = st.phase === 'new';
    fresh.hidden = !edit.hidden;
    box.readOnly = writing;
    drawCount(count, st.text);
    said.replaceChildren(...(writing ? [] : changed ? st.said : st.doubts).map(doubt));
    puts.hidden = !changed || writing || st.gone;
    put.disabled = st.putting || !st.text.trim();
    back.hidden = !st.base;
    busy.hidden = !writing;
    // Nothing to rewrite in an empty box, and none of it while the AI is at work.
    const can = st.can && st.can.ok && !st.gone;
    asks.hidden = !can || writing || !st.text.trim();
    unproven.hidden = !doubted().length;
    const aim = rework.target(st.row, st.text);
    shorter.hidden = !aim;
    aims.textContent = aim ? aim.line : '';
    aims.hidden = !aim;
    const why = !st.can || st.can.ok || writing ? [] : whyNot(st.can);
    off.replaceChildren(...why);
    off.hidden = !why.length;
    drawNote();
  }

  /** Why the AI can't be asked about this one, where its buttons would be. */
  function whyNot({ code, reason, error }) {
    if (code === 'human') return ['This employer asks for your own words, so JobToFill only checks the length.'];
    if (code === 'withheld') return ['JobToFill doesn’t send this question to the AI. You can change it by hand.'];
    if (code === 'off') return [NOT_ASKED[reason] || ''];
    if (code !== 'key') return [];
    if (/^Add your API key/.test(error)) return ['To have it rewritten, add an AI key in ', aiSettings(), '.'];
    return [`To have it rewritten, look at `, aiSettings(), `: ${error}`];
  }

  /** The new version, with what it rests on, what is doubted, and the one before it. */
  function drawNew() {
    const { made } = st;
    if (!made) return fresh.replaceChildren();
    const head = (title, text, tag = 'div') => {
      const n = el('span', { className: 'rw-count' });
      drawCount(n, text);
      return el(tag, { className: 'rw-head' }, el('strong', { textContent: title }), n);
    };
    const quotes = restsOn(made);
    const take = press('Use this', () => use(made.value), 'small primary');
    fresh.replaceChildren(
      head('New', made.value),
      line(
        'rw-text',
        ...pieces(made.value, made).map((p) => (p.doubted ? el('mark', { textContent: p.text }) : p.text)),
      ),
      ...(quotes.length ? [line('from', 'It rests on your own words:')] : []),
      ...quotes.map((t) => el('blockquote', { textContent: t })),
      el('div', { className: 'rw-said' }, ...made.warnings.map(doubt)),
      el('details', {}, head('Before', st.text, 'summary'), line('rw-text', st.text)),
      el(
        'div',
        { className: 'rw-row' },
        take,
        ...(st.gone ? [] : [press('Try again', () => ask(made.ask, made.words, made.value))]),
        press('Keep the old one', keep, 'link'),
      ),
    );
    take.disabled = st.putting || st.gone;
    return take;
  }

  /** What came of the last press, with what can be done about it. */
  function drawNote() {
    const n = st.note;
    note.hidden = !n;
    note.className = `rw-note ${n ? n.kind : ''}`;
    if (!n) return note.replaceChildren();
    const copy = () => press('Copy', (e) => copied(e.currentTarget, n.text));
    const says = {
      done: () => [line('', n.words)],
      missing: () => [line('', el('strong', { textContent: n.words }), ' Add it to ', story(), ', or type it above.')],
      changed: () => [
        line('', 'The form has something else in this box now.'),
        el(
          'div',
          { className: 'rw-row' },
          press('Load it', () => ((st.doubts = []), take(n.value))),
          press('Replace it anyway', () => use(n.text, n.value)),
        ),
      ],
      gone: () => [line('', 'This question is no longer on the page.'), ...(n.text ? [copy()] : [])],
      busy: () => [line('', 'A fill is at work: try again in a moment.')],
      refused: () => [line('', n.words || 'The page didn’t take it.'), copy()],
      trouble: () => {
        const at = line('');
        tell(at, n.words, { url: n.url, action: n.action });
        return [at];
      },
    }[n.kind];
    note.replaceChildren(...says());
  }

  async function copied(button, text) {
    const ok = await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
    button.textContent = ok ? 'Copied' : 'It couldn’t be copied';
  }

  /* ------------------------------------------------------- typing by hand */

  function check() {
    clearTimeout(timer);
    st.said = dirty() ? rework.checks(st.text, st.row, st.check, st) : [];
  }

  /** The text in the box from now on: the page's own, or the one before. */
  function take(text) {
    Object.assign(st, { text, base: text, phase: 'edit', made: null, note: null, said: [] });
    box.value = text;
    draw();
    grow();
    box.focus();
  }

  box.addEventListener('input', () => {
    st.text = box.value;
    if (st.note && st.note.kind !== 'gone') st.note = null;
    clearTimeout(timer);
    timer = setTimeout(() => (check(), draw()), PAUSE);
    draw();
    grow();
  });

  /* ------------------------------------------------------- asking the AI */

  /** The panel's end of the line the background watches: closed with the panel, what is being written ends. */
  function hold() {
    if (port) return;
    port = api.runtime.connect({ name: `jtf-rework:${tabId}:${st.row.id}` });
    port.onDisconnect.addListener(() => (port = null));
  }

  /** Ask for a new version: one of the buttons, or `wish`, their own line; `again`: the version just turned down. */
  async function ask(kind, wish = '', again = '', retried = false) {
    const consent = requestAiConsent(); // Firefox asks only straight from the press
    const mine = ++turn;
    Object.assign(st, { phase: 'writing', note: null, made: null });
    drawNew();
    draw();
    halt.focus();
    const late = () => closed || mine !== turn;
    const allowed = await consent.catch(() => false);
    if (late()) return;
    if (!allowed) return edited({ kind: 'trouble', words: NOT_ASKED.consent, action: allow(kind, wish, again) });
    hold();
    const value = st.text.trim();
    const r =
      (await send({ type: 'jtf:rework', ask: kind, words: wish, value, again, drafts: st.drafts.slice(-6) })) || {};
    if (late()) return;
    if (r.ok && r.value) {
      st.drafts.push(r.value);
      if (same(r.value, value))
        return edited({ kind: 'trouble', words: 'The AI gave back the same words. Say what should change.' });
      Object.assign(st, { phase: 'new', made: { ...r, ask: kind, words: wish } });
      if (kind === '') words.value = '';
      const there = has();
      const use = drawNew();
      draw();
      if (there) use.focus();
      return;
    }
    if (r.ok) return edited({ kind: 'missing', words: r.missing });
    if (r.error === 'gone' && !r.code)
      return edited({ kind: 'trouble', words: 'JobToFill was updated. Reopen this panel.' });
    if (r.code === 'gone' && !retried && (await foundAgain()) && !late()) return ask(kind, wish, again, true);
    if (late()) return;
    if (r.code === 'gone') return edited({ kind: 'gone', text: dirty() ? st.text : '' });
    if (r.code === 'stopped') return edited(null);
    if (r.code === 'key' && r.reason === 'consent')
      return edited({ kind: 'trouble', words: NOT_ASKED.consent, action: allow(kind, wish, again) });
    if (['human', 'withheld', 'off', 'key'].includes(r.code)) {
      know(r);
      return edited(null);
    }
    // Trouble with no page of the provider's to put it right on (a key turned down): the AI settings.
    const ours = !r.url && r.why && !NOT_SETTINGS.has(r.why);
    const action = ours ? { textContent: 'Open AI settings', onclick: toSettings('letters') } : undefined;
    edited({ kind: 'trouble', words: r.error || 'It gave no answer.', url: r.url, action });
  }

  const allow = (...what) => ({ textContent: 'Allow', onclick: () => ask(...what) });

  /** Back to the box, with what there is to say. */
  function edited(says) {
    const there = has();
    Object.assign(st, { phase: 'edit', made: null, note: says });
    drawNew();
    draw();
    grow();
    if (there) box.focus();
  }

  function stop() {
    turn++;
    send({ type: 'jtf:rework-stop' });
    edited(null);
  }

  const keep = () => edited(null);

  /** The page may have drawn this box again, as another: it is read afresh, and the panel gives its row (close.update). */
  async function foundAgain() {
    const { id } = st.row;
    if (ctx.tabId === tabId) await ctx.refresh({ fresh: true });
    return !closed && st.row.id !== id;
  }

  /* --------------------------------------------------- into the form */

  /** The one write: `text` into the page's box, while it still holds what was last seen here (or `was`). */
  async function use(text, was = st.base, retried = false) {
    if (st.putting) return;
    const wrote = text.trim();
    Object.assign(st, { putting: true, note: null });
    drawNew();
    draw();
    const r = (await ctx.set(st.row, { tabId, text: wrote, was: was.slice(0, 8000) })) || {};
    if (r.reason === 'gone' && !retried && (await foundAgain())) {
      st.putting = false;
      return use(text, was, true);
    }
    st.putting = false;
    if (closed) return;
    if (!r.ok) {
      const kind = ['changed', 'gone', 'busy'].includes(r.reason) ? r.reason : 'refused';
      const why = r.error === 'gone' ? 'JobToFill was updated. Reopen this panel.' : '';
      st.note = { kind, text: wrote, value: r.value || '', words: why };
      st.gone = kind === 'gone';
      drawNew();
      return draw();
    }
    const now = typeof r.value === 'string' && r.value ? r.value : wrote;
    const cut = !same(now, wrote) && same(now, wrote.slice(0, now.length));
    const how = same(now, wrote)
      ? 'In the form.'
      : cut
        ? `In the form, as far as the box takes: its first ${plural(now.length, 'character')}.`
        : 'In the form, as the page changed it.';
    const there = has();
    const left = (st.made ? st.made.warnings : st.said).filter(rework.isDoubt);
    unsaved.delete(key);
    Object.assign(st, { wrote: { at: Date.now(), over: was }, text: now, base: now });
    Object.assign(st, { phase: 'edit', made: null, said: [], doubts: left });
    box.value = now;
    st.note = { kind: 'done', words: `${how} It’s yours now: JobToFill won’t change it.` };
    drawNew();
    draw();
    grow();
    if (there) box.focus({ preventScroll: true });
    ctx.refresh();
    const saved = await send({ type: 'jtf:rework-used', value: now, drafts: st.drafts.slice(-6) });
    if (closed || !saved || !saved.saved || !st.note || st.note.kind !== 'done') return;
    st.note.words += ' Saved with your answers for next time.';
    draw();
  }

  /* ------------------------------------------------- opening and closing */

  /** Whether the AI can be asked, as the background says. */
  function know(can) {
    st.can = can;
    asked.set(
      tabId,
      can.ok || can.code === 'key' ? { ok: can.ok, code: can.code, reason: can.reason, error: can.error } : null,
    );
  }

  async function open() {
    const [r, status] = await Promise.all([send({ type: 'jtf:rework-ready' }), send({ type: 'jtf:ai-status' })]);
    if (closed) return;
    // What the AI wrote for this question, and what was doubted of it.
    const run = (status && status.run) || {};
    const items = [...(run.items || []), ...(run.earlier || [])].filter((i) => same(i.question, st.row.question));
    st.drafts.unshift(...items.map((i) => i.value).filter((v) => typeof v === 'string'));
    const its = items.find((i) => same(i.value, st.base));
    st.doubts = (its && its.warnings) || [];
    if (r && (r.ok || r.code)) {
      if (r.code !== 'gone') know(r);
      st.check = r.check || null;
    }
    check();
    draw();
    all.classList.add('ready'); // its doubts are here now, by the words: the row's own line goes (rework.css)
  }

  all.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (st.phase === 'writing') return stop();
    if (st.phase === 'new') return keep();
    // Closed as its own button closes it, and the keyboard goes back there.
    const button = host.parentElement && host.parentElement.querySelector('.acts [aria-expanded]');
    if (button) button.click();
    if (button) button.focus();
  });

  host.replaceChildren(all);
  drawNew();
  draw();
  grow();
  box.focus({ preventScroll: true });
  box.setSelectionRange(box.value.length, box.value.length);
  all.scrollIntoView({ block: 'nearest' });
  open();

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    if (st.phase === 'writing') send({ type: 'jtf:rework-stop' });
    if (port) port.disconnect();
    if ((dirty() || st.made) && st.text.trim()) unsaved.set(key, { text: st.text, base: st.base, made: st.made });
    else unsaved.delete(key);
    host.replaceChildren();
  };
  /** The row read again. What the page's box holds now is shown, unless you were changing it. */
  close.update = (next) => {
    if (!next) {
      if (st.gone) return;
      if (st.phase === 'writing') stop();
      st.gone = true;
      st.note = { kind: 'gone', text: st.made ? st.made.value : dirty() ? st.text : '' };
      drawNew();
      return draw();
    }
    // (A read that was under way as an answer went in still has the one before it.)
    const old = next.value === st.wrote.over && Date.now() - st.wrote.at < 3000;
    const follows = st.phase === 'edit' && !st.putting && !dirty() && next.value !== st.base && !old;
    st.row = next;
    if (st.gone) {
      st.gone = false;
      st.note = null;
      drawNew();
    }
    if (follows) {
      st.base = st.text = box.value = next.value;
      st.note = null;
      grow();
    }
    draw();
  };
  close.held = () => dirty() || !!st.made || st.phase === 'writing';
  return close;
}
