/*
 * JobToFill — what went in stays in. A careers site can go on changing a form long after a fill has finished: it reads
 * the CV on its server and, ten seconds later, draws the boxes again, empty where the CV said nothing ("It filled my
 * school email… then after the quick apply finished the email just disappeared"). This keeps the list of what a frame's
 * fills put in, looks at those boxes for a while afterwards, and puts back what the page emptied: quietly, never what
 * the person changed, and twice at most for one box.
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

  /**
   * One frame's list, over what it needs of the page (main.js; a stand-in in the unit tests):
   * `scan()` its fields now, { fields, results }; `holds(field)` whether one holds something; `open(field)` whether it
   * can be written to; `yours(entry)` '' or why a box is the person's ('edited': they changed it, 'in it': they went
   * into it, 'swept': something they pressed or chose just now emptied it); `place()` the page's address, `now()` its clock; `busy()` a fill is under way; `turn(fn)` runs it when
   * none is; `quiet()` waits for the page to stop changing; `moved()` whether its form has changed since it was last
   * asked; `rest()` nothing is watched any more; `put(entry)` writes the answer again, true when it is in;
   * `left(entries)` those given up.
   */
  function create(page) {
    // element -> { field, v, is(field, r), label, ai, puts, given, at, place }
    const entries = new Map();
    let until = 0;
    let timer = null;

    const watching = () => Date.now() < until && entries.size > 0;

    /** Is this entry's box still the one on the page, every button of a group with it? */
    const there = ({ field }) => [field.el, ...(field.members || [])].every((el) => el.isConnected);

    /** Add what a fill put in: `v` its value, `is` how its box is told again once the page draws another. */
    function note(list) {
      for (const e of list)
        entries.set(e.field.el, { puts: 0, given: false, at: page.now(), place: page.place(), ...e });
    }

    /** Is this box (emptied, or `made` anew) the person's now? One they changed is forgotten, one they are in left. */
    function theirs(e, made) {
      const why = page.yours(e);
      if (why === 'edited' || (why === 'swept' && !(made && page.holds(made)))) entries.delete(e.field.el);
      // Its answer went all the same, so if it is still empty at the end that is said (see lost).
      else if (why === 'in it') e.given = true;
      return why;
    }

    /**
     * Boxes the page made anew, found again by what they ask. Only on what is still the same form: with most of it
     * gone (the next step of an application, a page that says "Thank you"), a box that happens to ask the same is
     * another one. `drop`: those not found are forgotten.
     */
    function find(drop, scanned) {
      const away = [...entries.values()].filter((e) => !there(e));
      if (!away.length) return;
      const { fields, results } = scanned || page.scan();
      const place = page.place();
      const hits = [];
      for (const e of away) {
        const same = fields.filter((f, i) => e.is(f, results[i]) && !(entries.has(f.el) && f.el !== e.field.el));
        if (e.place === place && same.length === 1) hits.push([e, same[0]]);
      }
      const same = (entries.size - away.length + hits.length) * 2 > entries.size;
      for (const [e, field] of same ? hits : []) {
        theirs(e, field);
        if (!entries.delete(e.field.el)) continue;
        e.field = field;
        entries.set(field.el, e);
      }
      if (drop) for (const [el, e] of [...entries]) if (!there(e)) entries.delete(el);
    }

    /** The entries whose boxes the page has emptied: not the person's doing, and not given up already. */
    function emptied() {
      if (!watching() || page.moved()) find(false);
      return [...entries.values()].filter(
        (e) => !e.given && there(e) && !page.holds(e.field) && page.open(e.field) && !theirs(e),
      );
    }

    /** Put back what the page emptied, once it has gone quiet. Returns how many went in. Only in the frame's turn. */
    async function restore() {
      if (!emptied().length) return 0;
      await page.quiet();
      let n = 0;
      const left = [];
      for (const e of emptied()) {
        if (e.puts < PUTS) {
          e.puts++;
          if (await page.put(e)) {
            n++;
            continue;
          }
        }
        e.given = true;
        left.push(e);
      }
      if (left.length) page.left(left);
      return n;
    }

    function arm() {
      clearTimeout(timer);
      timer = watching() ? setTimeout(look, LOOK) : null;
      if (!timer) page.rest();
    }

    function look() {
      if (page.busy() || !emptied().length) return arm();
      return page.turn(restore).then(arm, arm);
    }

    return {
      note,
      restore,
      /** Forget the boxes of a step left behind: a new fill's page is the form now. */
      renew: (scanned) => find(true, scanned),
      /** Look at the boxes for a while from now: longer once a document went in, which the page may be reading. */
      watch(uploaded) {
        until = Math.max(until, Date.now() + (uploaded ? AFTER_UPLOAD : AFTER_FILL));
        arm();
      },
      /** The person sent the form or went on: what the page empties after that is no loss. A later fill looks again. */
      rest() {
        until = 0;
        arm();
      },
      /** Undo: nothing here is a fill's any more. */
      clear() {
        this.rest();
        entries.clear();
      },
      watching,
      has: (el) => entries.has(el),
      /** Was this box's answer lost to the page for good, and is the box still empty? */
      lost: (el) => {
        const e = entries.get(el);
        return !!e && e.given && !page.holds(e.field);
      },
    };
  }

  JTF.keep = { create, LOOK, AFTER_FILL, AFTER_UPLOAD, PUTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = JTF.keep;
})(typeof globalThis !== 'undefined' ? globalThis : this);
