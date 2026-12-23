/*
 * JobToFill — what went in stays in. A careers site can go on changing a form long after a fill has finished: it reads
 * the CV on its server and, ten seconds later, draws the boxes again, empty where the CV said nothing ("It filled my
 * school email… then after the quick apply finished the email just disappeared"). This keeps the list of what a frame's
 * boxes held, looks at them for a while afterwards, and puts back what the page emptied, quietly, twice at most.
 *
 * One rule. An answer goes back only into the box that asks its question, while that box still asks it, and only when
 * the page emptied it: not when the person did, by changing it or with something they pressed or chose. The person
 * comes first: the box they are in waits, and so does every box while they type. An answer that is given up is said
 * (left), so that no card goes on saying that everything is in.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // How often the boxes are looked at, and for how long: a CV can take half a minute to be read.
  const LOOK = 400;
  const AFTER_FILL = 8000;
  const AFTER_UPLOAD = 45000;
  // Times one box is put back. A page that empties it again after that won't have it: it is left, and said.
  const PUTS = 2;
  // One that couldn't be put back is tried again after this: a list of states comes once its country is in.
  const RETRY = 2000;
  // One that a choice of the person's took along is theirs to answer again, and said once they have had this long to.
  const TO_ANSWER = 6000;

  /**
   * One frame's list, over what it needs of the page (main.js; a stand-in in the unit tests):
   * - `scan()` its fields now, { fields, results }; `holds(field)` whether one holds something; `open(field)` whether it
   *   can be written to, `shown(field)` whether it could be, were it switched on;
   * - `yours(entry)` '' for a box the page emptied, else whose doing it is: 'theirs' (the person emptied it, or pressed
   *   what did), 'swept' (something they did seems to have taken it along) or 'in it' (they are in it);
   * - `typed(entry)` what the person has put in its box since, to keep in its place, or null; `typing()` whether they
   *   are at a box right now;
   * - `place()` the page's address, `now()` its clock, `moved()` whether its form has changed since that was last asked;
   * - `busy()` a fill is under way; `turn(fn)` runs it when none is; `quiet()` waits for the page to stop changing;
   * - `put(entry)` writes the answer again, true when it is in; `rest()` the boxes are not watched any more;
   * - `anew(entry)` its box, drawn again by the page, holds something;
   * - `left(entries)` those given up, each with why (`given`): 'emptied' (again and again), 'swept', or 'lost' (it was
   *   emptied, and couldn't be put back).
   */
  function create(page) {
    // element -> { field, v, is(field, r), label, ai, own, at, seen, gone, place, puts, retry, given }: `at` when the
    // answer went in, `seen` when its box last held it (at `place`), `gone` when it was first found empty. And
    // renamed(field, r), whether a box asks the same in other words, this answer in it; reword(field, r) makes it so.
    const entries = new Map();
    let until = 0;
    let timer = null;

    const all = () => [...entries.values()];
    const watched = () => Date.now() < until;
    const watching = () => entries.size > 0 && (page.busy() || watched());

    /** Is this entry's box still the one on the page, every button of a group with it? */
    const there = ({ field }) => [field.el, ...(field.members || [])].every((el) => el.isConnected);
    const forget = (e) => entries.delete(e.field.el);

    function keep(e) {
      const now = page.now();
      const fresh = { puts: 0, retry: 0, given: '', at: now, seen: now, gone: 0, place: page.place() };
      entries.set(e.field.el, { ...fresh, ...e });
    }

    /** Add what boxes hold: `v` its value, `is` how its box is told from any other. */
    function note(list) {
      list.forEach(keep);
      if (!timer) arm();
    }

    /**
     * Which entries' boxes still ask what they asked, by one reading of the page: a box the page made anew is found
     * again by its question, and one that asks something else now (an application that asks its next step in the same
     * boxes) is let go. With most of the form gone or changed it is another form, and a box there that happens to ask
     * the same another box: nothing goes into it. `drop`: those not found are forgotten too.
     */
    function find(drop, { fields, results }) {
      const at = new Map(fields.map((f, i) => [f.el, i]));
      const place = page.place();
      const stays = (e) => {
        const i = at.get(e.field.el);
        // One that is no field just now (switched off, folded away) waits.
        const same = i == null || ((e.place === place || page.holds(e.field)) && e.is(fields[i], results[i]));
        return there(e) && same;
      };
      const stay = new Set(all().filter(stays));
      const away = all().filter((e) => !stay.has(e));
      const hits = new Map();
      for (const e of away) {
        if (e.place !== place) continue;
        const free = fields.map((_, i) => i).filter((i) => !stay.has(entries.get(fields[i].el)));
        let same = free.filter((i) => e.is(fields[i], results[i]));
        // Asked in other words now, with the answer in it: still this one's.
        if (!same.length && !there(e) && e.renamed) {
          same = free.filter((i) => e.renamed(fields[i], results[i]));
          if (same.length === 1) e.reword(fields[same[0]], results[same[0]]);
        }
        if (same.length === 1) hits.set(e, fields[same[0]]);
      }
      const form = (stay.size + hits.size) * 2 > entries.size;
      for (const e of away) if (drop || there(e) || (form && hits.has(e))) forget(e);
      if (form) for (const [e, field] of hits) entries.set(field.el, Object.assign(e, { field, anew: true }));
      else for (const e of all()) if (there(e) && !page.holds(e.field)) forget(e);
    }

    /**
     * Look at every box: note when it last held its answer, and what the person has made of it. Returns those found
     * empty and not given up yet. `seek`: boxes made anew are looked for first.
     */
    function look(seek) {
      if (seek && !all().every(there)) find(false, page.scan());
      const [now, place] = [page.now(), page.place()];
      for (const e of all()) {
        const typed = there(e) && page.typed(e);
        if (typed) keep({ ...typed, seen: e.seen, place: e.place });
      }
      return all().filter((e) => {
        if (!there(e)) return false;
        if (page.holds(e.field)) {
          if (e.anew) page.anew(e);
          Object.assign(e, { seen: now, place, gone: 0, anew: false });
        } else e.gone = e.gone || now;
        return !!e.gone && !e.given;
      });
    }

    /** Can it be written to now, and is it time to? */
    const ready = (e) => page.now() >= e.retry && page.open(e.field);

    /** Whose doing an empty box is (page.yours), or 'wait': it is the person's for now, and may not stay so. */
    function whose(e) {
      const why = page.yours(e);
      return why === 'in it' || (why === 'swept' && page.now() - e.gone < TO_ANSWER) ? 'wait' : why;
    }

    /** Give these up, each with why, and say so. */
    function give(list) {
      for (const [e, why] of list) e.given = why;
      if (list.length) page.left(list.map(([e]) => e));
    }

    /**
     * Put back what the page emptied, once it has gone quiet. Returns how many went in. Only in the frame's turn;
     * `waits`: not while the person is typing.
     */
    async function restore(waits) {
      if (!entries.size) return 0;
      if (!watching()) renew();
      if (!look(true).some(ready)) return 0;
      await page.quiet();
      find(false, page.scan());
      let n = 0;
      const left = [];
      for (const e of look().filter(ready)) {
        const why = whose(e);
        if (why === 'wait') continue;
        if (why === 'theirs') forget(e);
        else if (why || e.puts >= PUTS) left.push([e, why || 'emptied']);
        else if (waits && page.typing()) break;
        else {
          e.puts++;
          if (await page.put(e)) {
            n++;
            Object.assign(e, { at: page.now(), seen: page.now(), gone: 0 });
          } else if (e.puts >= PUTS) left.push([e, 'lost']);
          else e.retry = page.now() + RETRY;
        }
      }
      give(left);
      return n;
    }

    function arm() {
      clearTimeout(timer);
      timer = setTimeout(tick, LOOK);
    }

    function tick() {
      timer = null;
      const busy = page.busy();
      const due = look(!busy && page.moved()).filter((e) => ready(e) && whose(e) !== 'wait');
      // What was emptied while they were looked at still goes back in, however long the person types first.
      if (due.length) until = Math.max(until, Date.now() + 2 * LOOK);
      if (!watching()) return over();
      if (busy || !due.length || page.typing()) return arm();
      return page.turn(() => restore(true)).then(rearm, rearm);
    }
    // Not once the form was sent meanwhile (rest).
    const rearm = () => until && arm();

    /** The watch is over: what the page left empty is said, and nothing that is empty is kept for a later fill. */
    function over() {
      if (look(true).length) find(false, page.scan());
      const left = [];
      for (const e of look()) {
        const why = page.yours(e);
        // One the page has put away as well (a step before) is not asked any more.
        if (why === 'theirs' || !page.shown(e.field)) forget(e);
        else left.push([e, why === 'swept' ? why : 'lost']);
      }
      give(left);
      page.rest();
    }

    /**
     * A new fill's page is the form now: boxes of a step left behind are forgotten, and so are those empty by now, but
     * for what the page emptied while they were still being looked at.
     */
    function renew(scanned) {
      find(true, scanned || page.scan());
      const empty = look();
      if (!watched()) empty.forEach(forget);
    }

    return {
      note,
      restore,
      /** Forget what a new fill's page no longer has, or no longer holds. */
      renew,
      /** Look at the boxes for a while from now: longer once a document went in, which the page may be reading. */
      watch(uploaded) {
        until = Math.max(until, Date.now() + (uploaded ? AFTER_UPLOAD : AFTER_FILL));
        arm();
      },
      /** The form was sent or the step left: what the page empties after that is no loss. */
      rest() {
        until = 0;
        clearTimeout(timer);
        timer = null;
        page.rest();
      },
      /** Undo: nothing here is a fill's any more. */
      clear() {
        this.rest();
        entries.clear();
      },
      watching,
      has: (el) => entries.has(el),
      /** An answer taken out again, as the page won't have it: nothing to put back. */
      drop: (el) => entries.delete(el),
      /** The boxes looked after, still on the page. */
      boxes: () => [...entries.keys()].filter((el) => el.isConnected),
      /** Why this box's answer was given up (see left), while the box is still empty; '' for any other. */
      lost: (el) => {
        const e = entries.get(el);
        return e && e.given && !page.holds(e.field) ? e.given : '';
      },
    };
  }

  JTF.keep = { create, LOOK, AFTER_FILL, AFTER_UPLOAD, PUTS, RETRY, TO_ANSWER };
  if (typeof module !== 'undefined' && module.exports) module.exports = JTF.keep;
})(typeof globalThis !== 'undefined' ? globalThis : this);
