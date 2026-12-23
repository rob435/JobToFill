// End-to-end: the panel beside the page (panel/), opened as a page of its own for a tab: a headless browser has no side
// panel to show (docs/development.md has the checklist for the real one). What it lists and in which group, the page
// and the list following each other, a fill that is never read into, the steps left behind, frames, and that nothing
// sensitive is in it or kept.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch, PROFILE, RESUME_PDF, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let ai;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  ai = await mockAi({ doubt: true });
  h = await launch();
  const id = await h.setProfile(PROFILE);
  await h.bg(
    async ([profileId, dataUrl, base]) => {
      const { store } = globalThis.JTF;
      const cv = { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl };
      await store.setDoc(profileId, 'resume', cv);
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('k');
    },
    [id, RESUME_PDF, ai.url],
  );
});
after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

/** The page's tab in front, as beside a real panel: Firefox tells a page in a tab behind nothing of where its focus is. */
const inFront = (page) => (isFirefox ? page.bringToFront() : null);

/** The panel for a page's tab: { tab, call, close, see(), press(question), until(fn, arg) }. */
async function panel(page, { more = '' } = {}) {
  const tab = page ? await h.tabId(page) : 0;
  const p = await h.extPage(`panel/panel.html${tab ? `?tab=${tab}` : ''}${more}`);
  const see = () => p.call(seen);
  return {
    tab,
    call: p.call,
    close: p.close,
    see,
    /** Press a row's button (`nth` of those that ask the same). */
    press: (question, nth = 0) =>
      p.call(
        ([q, n]) => {
          const asks = (b) => b.querySelector('.q').firstChild.textContent === q;
          const hit = [...document.querySelectorAll('.ask-row > .ask')].filter(asks)[n];
          hit.click();
          return hit.getAttribute('aria-expanded');
        },
        [question, nth],
      ),
    /** What the panel shows, once `ok(shown)` says yes. */
    async once(ok, what, timeout = 15000) {
      const deadline = Date.now() + timeout;
      for (;;) {
        const now = await see();
        if (ok(now)) return now;
        if (Date.now() > deadline) throw new Error(`Never ${what}: ${JSON.stringify(now, null, 1).slice(0, 3000)}`);
        await wait(100);
      }
    },
  };
}

/** What a panel shows, read from its page. */
function seen() {
  const shown = (n) => !!n && !n.hidden && n.getClientRects().length > 0;
  const say = (sel, root = document) => {
    const n = root.querySelector(sel);
    return n && !n.hidden ? n.textContent.trim() : '';
  };
  const groups = {};
  for (const g of document.querySelectorAll('.group'))
    groups[g.classList[1]] = [...g.querySelectorAll('.ask-row')].map((li) => ({
      q: li.querySelector('.q').firstChild.textContent,
      section: say('.q .under', li),
      who: say('.who', li),
      v: say('.v', li),
      why: say('.why', li),
      doubt: say('.doubt', li),
      said: say('.said', li),
      body: shown(li.querySelector('.body')) ? li.querySelector('.facts').textContent : '',
      here: li.classList.contains('here'),
      shown: shown(li),
    }));
  return {
    what: say('#what'),
    where: say('#where'),
    button: say('#fill'),
    live: shown(document.querySelector('#live')) ? say('#live .words') : '',
    note: say('#note'),
    calm: shown(document.querySelector('.calm')) ? say('.calm') : '',
    unread: say('#unread'),
    over: say('#over'),
    heads: [...document.querySelectorAll('.group .fold')].map((b) => b.textContent),
    ...groups,
  };
}

const asked = (list) => (list || []).map((r) => r.q);
const rowOf = (shown, q, nth = 0) =>
  ['needs', 'optional', 'read', 'waiting', 'filled'].flatMap((g) => shown[g] || []).filter((r) => r.q === q)[nth];

/** How often the page was scanned for the sheet, and whether a fill is at work in it. */
const readsOf = (tab) =>
  h.bg(async (id) => {
    const v = await globalThis.JTFBackground.sheets.read(id);
    return { reads: v.reads, busy: v.busy };
  }, tab);
const over = async (tab) => {
  const run = await globalThis.JTFBackground.runStatus(tab);
  return !!run && run.state !== 'running';
};
const press = (p, sel) => p.call((s) => document.querySelector(s).click(), sel);

test('the whole of a page: what waits before a fill, then what needs you, what to read, and what is in', async () => {
  const page = await h.open('beside.html');
  const p = await panel(page);
  const first = await p.once((s) => s.waiting, 'listed the page');
  assert.equal(first.what, 'Quantitative Research Intern - Northmoor Capital');
  assert.equal(first.button, 'Fill this page');
  assert.deepEqual(asked(first.needs), ['School', 'I confirm that what I have written is true and complete.']);
  assert.deepEqual(asked(first.optional), [
    'Middle name',
    'Cover letter',
    'Keep me updated about future opportunities',
  ]);
  assert.equal(first.optional[0].shown, false, 'folded away');
  assert.equal(first.waiting.length, 16);
  assert.deepEqual([rowOf(first, 'Email').v, rowOf(first, 'Email').who], ['ada@example.com', 'your profile']);
  assert.equal(rowOf(first, 'Gender').v, 'Your answer, not shown here');
  assert.equal(await value(page, '#email'), '', 'nothing was filled by looking');

  await press(p, '#fill');
  await until(h.bg, over, p.tab, 60000);
  const s = await p.once((x) => x.read && x.filled && !x.live, 'listed the filled page');
  assert.equal(s.what, 'Quantitative Research Intern');
  assert.equal(s.where, 'Northmoor Capital');
  assert.deepEqual(
    s.needs.map((r) => [r.q, r.section, r.v, r.why]),
    [
      ['Postcode', '', '94105', 'The page says: “Enter a UK postcode.”'],
      ['School', 'Sixth form or college', '', s.needs[1].why],
      ['I confirm that what I have written is true and complete.', '', '', 'A declaration for you to confirm.'],
    ],
  );
  assert.match(s.needs[1].why, /Your profile has nothing for it/);
  // The AI’s writing is to be read, with what its check doubted; its choice from a list is in, and says whose it is.
  assert.deepEqual(asked(s.read), ['Describe a project you are proud of, and what you would do differently']);
  assert.match(s.read[0].doubt, /^Check this is true: “I want to join Northmoor Capital/);
  assert.equal(s.read[0].who, 'AI');
  assert.equal(s.filled.length, 14);
  assert.equal(rowOf(s, 'Which of our research pods interests you most?').who, 'AI');
  assert.equal(rowOf(s, 'CV').v, 'ada_cv.pdf');
  assert.equal(rowOf(s, 'Gender').v, 'Answered, not shown here');
  assert.deepEqual(s.heads, ['Needs you3', '3 optional boxes are empty', 'Read these1', 'Filled14']);
  assert.equal(s.calm, '');
  // Never a row: the captcha’s letters, the hidden field.
  assert.equal(rowOf(s, 'Type the letters you see'), undefined);
  await page.close();
  await p.once((x) => x.note === 'That tab was closed.' && !x.button && !x.what, 'said the tab was closed');
  await p.close();
});

test('a tab closed while its list is being read stays closed in the panel', async () => {
  const page = await h.open('beside.html');
  const p = await panel(page);
  await p.once((s) => s.what, 'listed the page');
  // The next look at the page is taken now, and its answer comes only once the tab has gone.
  await p.call(() => {
    const { runtime } = globalThis.JTF.api;
    const send = runtime.sendMessage.bind(runtime);
    globalThis.held = 0;
    runtime.sendMessage = async (m) => {
      const got = await send(m);
      if (m.type !== 'jtf:sheet' || got.error) return got;
      globalThis.held++;
      return new Promise((done) => (globalThis.let = () => done(got)));
    };
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await until(p.call, () => globalThis.held > 0, null, 15000);
  await page.close();
  await p.once((x) => x.note === 'That tab was closed.', 'said the tab was closed');
  await p.call(() => globalThis.let());
  await wait(300);
  const s = await p.see();
  assert.deepEqual([s.note, s.what, s.button], ['That tab was closed.', '', '']);
  await p.close();
});

test('a row pressed opens and shows its box; a box you are in marks its row; what you type is followed without a scan', async () => {
  const page = await h.open('beside.html?follow');
  const p = await panel(page);
  await h.bg((id) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true }), p.tab);
  await until(h.bg, over, p.tab, 60000);
  await p.once((s) => s.read && !s.live, 'listed the filled page');

  // The row opens with the answer in full, and the page shows the box: focused, and outlined for a moment.
  assert.equal(await p.press('Describe a project you are proud of, and what you would do differently'), 'true');
  const outlined = () => {
    const el = document.querySelector('#project');
    return document.activeElement === el && el.style.outlineWidth === '3px';
  };
  await until((fn) => page.$eval('#project', fn), outlined);
  const open = await p.once((s) => s.read[0].body && s.read[0].here, 'opened and marked the row');
  assert.match(open.read[0].body, /I am keen to learn from the team at Northmoor Capital\./);
  assert.equal(await p.call(() => document.querySelector('.read mark').textContent.startsWith('I want to join')), true);

  // Focused on the page: its row is marked, its group unfolded while you are there, and nothing is opened. (Going into
  // a box takes the fill's outline off it: our own doing, and not the page drawing something to be scanned for.)
  // (What the fill stirred is read first, however long this machine takes over it.)
  let before;
  do {
    before = await readsOf(p.tab);
    await wait(1200);
  } while ((await readsOf(p.tab)).reads !== before.reads);
  await inFront(page);
  await page.focus('#email');
  const at = await p.once((s) => rowOf(s, 'Email').here, 'marked the row');
  assert.deepEqual([rowOf(at, 'Email').shown, rowOf(at, 'Email').body], [true, '']);
  assert.equal(await p.call(() => document.querySelectorAll('.ask-row.here').length), 1);

  // Thirty letters: the row says what the box says, it is yours now, and the page was not scanned for it.
  await page.type('#email', 'a'.repeat(30));
  const holds = await value(page, '#email');
  assert.ok(holds.includes('a'.repeat(30)), holds);
  const typed = await p.once((s) => rowOf(s, 'Email').v === holds, 'followed the typing');
  assert.equal(rowOf(typed, 'Email').who, 'you');
  // (Once more at most, for something the page drew meanwhile on a slow machine: never once a letter.)
  const after = await readsOf(p.tab);
  assert.ok(after.reads - before.reads <= 1, `${before.reads} reads before the letters, ${after.reads} after`);

  // Read and left, the AI’s answer is with the rest; the page’s complaint goes when the box is put right.
  await p.press('Which of our research pods interests you most?');
  await typeInto(page, '#postcode', 'SW1A 1AA');
  await page.focus('#email');
  const later = await p.once((s) => !s.read && !asked(s.needs).includes('Postcode'), 'moved what is settled');
  assert.equal(rowOf(later, 'Describe a project you are proud of, and what you would do differently').who, 'AI, read');

  // Typed into, a box that needed you stays where it is until you leave it: it doesn’t go from under your hands.
  await page.focus('#college_school');
  await p.once((s) => rowOf(s, 'School', 0).here, 'marked the empty school');
  await page.type('#college_school', 'Camden School');
  const here = await p.once((s) => rowOf(s, 'School').v === 'Camden School', 'followed the school');
  assert.deepEqual([asked(here.needs).includes('School'), rowOf(here, 'School').who], [true, 'you']);
  await page.focus('#email');
  await p.once((s) => !asked(s.needs).includes('School'), 'let it go');

  // “School” twice: two rows, in the page’s order, each under its own section.
  const schools = await p.see();
  assert.deepEqual(
    schools.filled.filter((r) => r.q === 'School').map((r) => r.v),
    ['University of Cambridge', 'Camden School'],
  );
  assert.equal(await page.$eval('#go', () => window.sent), 0);
  await page.close();
  await p.close();
});

test('the keys: arrows between rows with one tab stop, N for the next that needs you, and none while you type', async () => {
  const page = await h.open('beside.html?keys');
  const p = await panel(page);
  await p.once((s) => s.waiting, 'listed the page');
  const got = await p.call(() => {
    const key = (k, on = document.activeElement) =>
      on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const at = () => {
      const li = document.activeElement.closest('.ask-row');
      return li ? li.querySelector('.q').firstChild.textContent : document.activeElement.localName;
    };
    const stops = () => [...document.querySelectorAll('.ask-row > .ask')].filter((b) => b.tabIndex === 0).length;
    const out = { stops: [stops()], went: [] };
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'n', 'n']) {
      key(k);
      out.went.push(at());
    }
    out.stops.push(stops());
    const box = document.createElement('textarea');
    document.querySelector('.slot').append(box);
    document.querySelector('.slot').parentElement.hidden = false;
    box.focus();
    key('n', box);
    key('ArrowDown', box);
    out.typing = document.activeElement === box;
    return out;
  });
  assert.deepEqual(got.went, [
    'School',
    'I confirm that what I have written is true and complete.',
    'First name',
    'I confirm that what I have written is true and complete.',
    'School',
    'I confirm that what I have written is true and complete.',
  ]);
  assert.deepEqual(got.stops, [1, 1]);
  assert.equal(got.typing, true);
  await page.close();
  await p.close();
});

/** Every box of the fixture and what it holds. */
const held = (page) =>
  page.$$eval('form input, form select, form textarea', (boxes) =>
    boxes.map((b) => [
      b.id || b.name,
      b.type === 'checkbox' ? b.checked : b.type === 'file' ? b.files.length : b.value,
    ]),
  );

test('a fill is never read into: no scan until it ends, and the page holds what it holds with no panel open', async () => {
  const alone = await h.open('beside.html?alone&steps');
  await h.fill(alone);
  const expected = await held(alone);
  await alone.close();

  const page = await h.open('beside.html?watched&steps');
  const p = await panel(page);
  await p.once((s) => s.waiting, 'listed the page');
  await wait(1500);
  const before = await readsOf(p.tab);
  let running = true;
  const filling = h.fill(page).finally(() => (running = false));
  const during = [];
  while (running) {
    during.push(await readsOf(p.tab));
    // The panel asking for a fresh look all the while, as a person pressing about in it would.
    await p.call(() => document.dispatchEvent(new Event('visibilitychange')));
  }
  await filling;
  const busy = during.filter((r) => r.busy);
  assert.ok(busy.length, `the fill was seen at work (${during.length} looks)`);
  assert.deepEqual([...new Set(busy.map((r) => r.reads))], [before.reads]);
  const s = await p.once((x) => x.filled && !x.live && x.button === 'Fill this page', 'listed what went in');
  assert.equal(rowOf(s, 'Email').v, 'ada@example.com');
  assert.deepEqual(await held(page), expected);
  await page.close();
  await p.close();
});

test('a panel opened while a fill is at work says so, and has the rows when it ends', async () => {
  const page = await h.open('beside.html?during');
  const tab = await h.tabId(page);
  await h.bg((id) => {
    globalThis.jtfFill = globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true });
  }, tab);
  const p = await panel(page);
  await p.once((s) => s.live || s.filled, 'said a fill was at work');
  await until(h.bg, over, tab, 60000);
  const s = await p.once((x) => x.filled && !x.live && x.button === 'Fill this page', 'listed the page');
  assert.equal(s.filled.length, 14);
  await page.close();
  await p.close();
});

test('two steps: the rows change at Next, the step left is kept with the tab, and nothing is ever submitted', async () => {
  const page = await h.open('beside.html?steps');
  const p = await panel(page);
  await p.once((s) => s.where.endsWith('step 1 of 2'), 'said which step it is');
  await h.fill(page);
  await p.once((s) => s.filled && rowOf(s, 'Email').v === 'ada@example.com', 'listed step 1');
  await page.click('#go');
  const s = await p.once((x) => x.where.endsWith('step 2 of 2'), 'went on to step 2');
  assert.equal(rowOf(s, 'Email'), undefined);
  assert.ok(rowOf(s, 'CV'));
  const kept = await until(
    h.bg,
    async (id) =>
      (await globalThis.JTFBackground.sheets.record(id))?.steps[0] && globalThis.JTFBackground.sheets.record(id),
    p.tab,
  );
  assert.equal(kept.steps[0].rows.find((r) => r.question === 'Email').value, 'ada@example.com');
  assert.equal(kept.steps[0].progress.step, 1);
  const view = await h.bg((id) => globalThis.JTFBackground.sheets.read(id), p.tab);
  assert.deepEqual(
    view.earlier.map((e) => e.progress.step),
    [1],
  );
  assert.deepEqual(await page.$eval('#go', () => [window.pressed, window.sent]), [1, 0]);
  await page.close();
  await until(h.bg, async (id) => !(await globalThis.JTFBackground.sheets.record(id)), p.tab);
  await p.close();
});

test('a form in a frame is one list with the page around it; a frame nothing can read is said to be there', async () => {
  const page = await h.open('beside.html?frame');
  const p = await panel(page);
  const s = await p.once((x) => rowOf(x, 'First name'), 'listed the frame’s form');
  const view = await h.bg((id) => globalThis.JTFBackground.sheets.read(id), p.tab);
  assert.deepEqual([view.rows[0].question, view.rows[0].frameId, view.unread], ['Email me jobs like this', 0, 0]);
  assert.ok(view.rows.slice(1).every((r) => r.frameId > 0));
  assert.equal(s.unread, '');
  // Its box is shown through the frame.
  await p.press('First name');
  const frame = page.frames().find((f) => /inner/.test(f.url()));
  await until(
    (fn) => frame.$eval('#first_name', fn),
    () => document.activeElement.id === 'first_name',
  );
  await page.close();
  await p.close();

  const sealed = await h.open('beside.html?sealed&steps');
  const q = await panel(sealed);
  const t = await q.once((x) => x.unread, 'said what couldn’t be read');
  assert.equal(t.unread, 'One part of this page couldn’t be read.');
  await sealed.close();
  await q.close();
});

test('no form yet: it says so, and lists one as soon as the page draws it', async () => {
  const page = await h.open('beside.html?later');
  const p = await panel(page);
  const s = await p.once((x) => x.note && !/^Reading/.test(x.note), 'said there is no form');
  assert.match(s.note, /^No form found on this page\. If it opens after a button \(“Apply”\), press that/);
  assert.deepEqual([s.button, s.calm], ['Read it again', '']);
  await page.click('#apply');
  await p.once((x) => rowOf(x, 'First name') && !x.note, 'listed the form drawn since');
  await page.close();
  await p.close();
});

test('what a fill had to say that no row does is said in the panel: a list of jobs, a form gone', async () => {
  const list = await h.open('jobs-list.html');
  const p = await panel(list);
  await p.once((x) => x.button === 'Fill this page', 'read the list of jobs');
  await press(p, '#fill');
  const said = await p.once((x) => x.live && x.button !== 'Filling…', 'said why nothing went in');
  assert.equal(said.live, 'This is a list of jobs. Open the job, press Apply, then press Fill here.');
  await list.close();
  await p.close();
  // Workable's upload fails, and the page swaps its form for an apology with a chat box beside it.
  const page = await h.open('cv-parse.html');
  await page.evaluate(() =>
    document.getElementById('resume').addEventListener('change', () =>
      setTimeout(() => {
        const chat = '<label>Ask us anything <input name="q"></label>';
        document.body.innerHTML = `<h1>Sorry, an unknown error occurred</h1>${chat}`;
      }, 600),
    ),
  );
  const q = await panel(page);
  await q.once((x) => rowOf(x, 'First name'), 'listed the form');
  // The two are never beside each other, not even until the page is read again.
  await q.call(() => {
    globalThis.both = 0;
    new MutationObserver(() => {
      const said = document.querySelector('#live .words');
      const calm = document.querySelector('.calm');
      if (calm && !calm.hidden && said && /^The form is gone/.test(said.textContent)) globalThis.both++;
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await press(q, '#fill');
  await until(h.bg, over, q.tab, 60000);
  const gone = await q.once((x) => /^The form is gone/.test(x.live), 'said the form is gone');
  assert.match(gone.live, /“Sorry, an unknown error occurred”\. Reload the page, then press Fill again\./);
  assert.equal(gone.calm, '');
  assert.equal(await q.call(() => globalThis.both), 0);
  await page.close();
  await q.close();
});

test('a page with more boxes than fit says so, and one the page redrew is read again', async () => {
  const page = await h.open('beside.html?more=150');
  const p = await panel(page);
  const s = await p.once((x) => x.over, 'said there is more');
  assert.equal(s.over, 'The page has more than fits here: see the page map.');
  const n = ['needs', 'optional', 'waiting', 'filled'].reduce((sum, g) => sum + (s[g] || []).length, 0);
  assert.equal(n, 160);

  await p.call(() => {
    window.told = [];
    const note = (list) => list.forEach((m) => window.told.push(m.target.textContent));
    for (const n of document.querySelectorAll('.said')) new MutationObserver(note).observe(n, { childList: true });
  });
  await page.$eval('#last_name', (el) => el.replaceWith(el.cloneNode(true)));
  await p.press('Last name');
  await until(p.call, () => window.told.includes('The page redrew this. Reading it again…'));
  await p.once((x) => rowOf(x, 'Last name') && !rowOf(x, 'Last name').said, 'read the page again');
  await p.press('Last name');
  await until(
    (fn) => page.$eval('#last_name', fn),
    () => document.activeElement.id === 'last_name',
  );
  await page.close();
  await p.close();
});

test('the AI’s doubts outlive the background worker’s memory, and go with the tab', async () => {
  const page = await h.open('beside.html?worker');
  const tab = await h.tabId(page);
  await h.bg((id) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true }), tab);
  await until(h.bg, over, tab, 60000);
  await until(h.bg, async (id) => !!(await chrome.storage.session.get(`airun:${id}`))[`airun:${id}`], tab);
  const run = await h.bg(async (id) => {
    globalThis.JTFBackground.aiRuns.delete(id);
    return (await globalThis.JTFBackground.handlers['jtf:ai-status']({ tabId: id })).run;
  }, tab);
  assert.equal(run.status, 'done');
  assert.ok(run.items.some((i) => /^check this is true/.test((i.warnings || [])[0])));
  assert.ok(run.items.every((i) => /^\d+:/.test(i.id)));
  const p = await panel(page);
  const s = await p.once((x) => x.read, 'had the AI’s answers to read');
  assert.match(s.read[0].doubt, /^Check this is true/);
  await page.close();
  await until(h.bg, async (id) => !(await chrome.storage.session.get(`airun:${id}`))[`airun:${id}`], tab);
  await p.close();
});

test('no password, and no answer to a diversity question, is in the panel or in what the browser keeps', async () => {
  const page = await h.open('beside.html?password&steps');
  const p = await panel(page);
  await p.once((s) => s.waiting, 'listed the page');
  await typeInto(page, '#password', 'correct-horse-9');
  await h.fill(page);
  const one = await p.once((s) => s.filled, 'listed step 1');
  assert.equal(rowOf(one, 'Choose a password for your candidate account').v, 'Filled, never shown');
  const text = async () => (await p.call(() => document.body.textContent)) + JSON.stringify(await p.see());
  const first = await text();
  await page.click('#go');
  await p.once((s) => s.where.endsWith('step 2 of 2'), 'went on');
  await h.fill(page);
  await p.once((s) => s.filled && rowOf(s, 'Gender').v === 'Answered, not shown here', 'listed step 2');
  await p.press('Gender');
  await wait(300);
  assert.equal(await value(page, '#gender'), 'Female');
  const everything =
    first + (await text()) + (await h.bg(async () => JSON.stringify(await chrome.storage.session.get())));
  assert.match(everything, /ada@example\.com/);
  assert.doesNotMatch(everything, /correct-horse|Female|Prefer not to say|1990-12-10/);
  await page.close();
  await p.close();
});

test('what a page says of a private answer is kept without it: its complaint, its help, the button’s name', async () => {
  const page = await h.open('turned-down.html');
  const tab = await h.tabId(page);
  const sheet = await h.bg((id) => globalThis.JTFBackground.handlers['jtf:sheet']({ tabId: id, asked: true }), tab);
  const kept = await h.bg((id) => chrome.storage.session.get(`sheet:${id}`), tab);
  assert.deepEqual(
    sheet.rows.filter((r) => r.hidden).map((r) => [r.question, r.said, r.help]),
    [
      [
        'Date of birth',
        "The value '…' is not valid for Date of birth.",
        "The value '…' is not valid for Date of birth.",
      ],
      [
        'National Insurance number',
        '… is not a valid National Insurance number.',
        '… is not a valid National Insurance number.',
      ],
      ['Do you have any unspent convictions?', 'marked invalid', 'Please give details of “…” below.'],
      ['Do you have a medical condition we should know about?', '', ''],
      ['Veteran status Required', '', ''],
    ],
  );
  for (const text of [JSON.stringify(sheet), JSON.stringify(kept)])
    for (const secret of ['31/12/1990', 'QQ123456', 'protected veteran', '“Yes”'])
      assert.ok(!text.includes(secret), secret);
  // Any other complaint is the page's, word for word.
  assert.match(sheet.rows.find((r) => r.question === 'Notice period in weeks').help, /^97 is too long/);
  await page.close();
});

test('codes, a bank’s numbers, the box for more on a private answer and what the page says of either are never kept', async () => {
  const page = await h.open('more-detail.html');
  const tab = await h.tabId(page);
  const p = await panel(page);
  await p.once((s) => s.filled || s.needs || s.optional, 'listed the page');
  const text = (await p.call(() => document.body.textContent)) + JSON.stringify(await p.see());
  const kept = await h.bg(async () => JSON.stringify(await chrome.storage.session.get()));
  const sheet = await h.bg((id) => globalThis.JTFBackground.handlers['jtf:sheet']({ tabId: id, asked: true }), tab);
  assert.deepEqual(
    sheet.rows.filter((r) => r.hidden).map((r) => [r.question, r.hidden]),
    [
      ['Enter the token from your authenticator app', 'secret'],
      ['Token', 'secret'],
      ['SWIFT', 'secret'],
      ['Do you have a disability?', 'private'],
      ['Nature of condition', 'private'],
      ['What is your ethnic group?', 'private'],
      ['If other, please specify', 'private'],
      ['Which of these apply to your health?', 'private'],
      ['Date of birth', 'private'],
    ],
  );
  // (On their own: a time in ms may have "2010" in it.)
  for (const all of [text, kept, JSON.stringify(sheet)])
    assert.doesNotMatch(all, /(?<!\d)(482913|2010)(?!\d)|77fe19|NWBKGB2L|Narcolepsy|Yoruba|Kurdish|Epilepsy|asthma/);
  // Any other answer, and what the page says of it, is there word for word.
  assert.equal(sheet.rows.find((r) => r.question === 'Notice period').help, 'Seven weeks is longer than most');
  await page.close();
  await p.close();
});

test('a panel that follows the tab you are on reads none until you ask, and keeps to what it can work on', async () => {
  const page = await h.open('beside.html?asked');
  const tab = await h.tabId(page);
  const p = await panel(null); // the browser’s own button: no tab named
  const off = await p.once((s) => s.note, 'said what it can’t do');
  assert.deepEqual([off.note, off.button, off.what], ['JobToFill can’t work on this page.', '', ''], 'its own page');
  await h.bg((id) => globalThis.JTF.api.tabs.update(id, { active: true }), tab);
  const s = await p.once((x) => x.button === 'Read this page', 'followed the tab');
  assert.deepEqual(
    [s.what, s.note],
    ['Quantitative Research Intern - Northmoor Capital', 'Lists every question here. Nothing is filled or sent.'],
  );
  assert.equal(s.waiting, undefined);
  assert.equal(await h.bg((id) => globalThis.JTFBackground.sheets.record(id), tab), null, 'and nothing was kept');
  await press(p, '#fill');
  await p.once((x) => x.waiting && x.button === 'Fill this page', 'read it when asked');
  await page.close();
  await p.close();
});

test(
  'a worker that was asleep is asked again; an extension updated under the panel says so',
  { skip: isFirefox },
  async () => {
    const page = await h.open('beside.html?asleep');
    const p = await panel(page);
    await p.once((s) => s.waiting, 'listed the page');
    const again = () => p.call(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.call(() => {
      const real = chrome.runtime.sendMessage.bind(chrome.runtime);
      window.failed = 0;
      chrome.runtime.sendMessage = async (m) => {
        if (window.gone) throw new Error('Extension context invalidated.');
        if (m.type === 'jtf:sheet' && !window.failed++)
          throw new Error('Could not establish connection. Receiving end does not exist.');
        return real(m);
      };
    });
    await typeInto(page, '#middle_name', 'Byron');
    await again();
    await p.once((s) => rowOf(s, 'Middle name').v === 'Byron' && !s.note, 'asked once more');
    await p.call(() => (window.gone = true));
    await again();
    const s = await p.once((x) => x.note, 'said it was updated');
    assert.deepEqual([s.note, s.button], ['JobToFill was updated. Reopen this panel.', '']);
    await page.close();
    await p.close();
  },
);

test('opened from the popup, the shortcut and the menu: for the right tab, and before anything is waited for', async () => {
  const page = await h.open('beside.html?open');
  const tab = await h.tabId(page);
  const popup = await h.extPage(`popup/popup.html?tab=${tab}`);
  const button = await until(popup.call, () => {
    const b = document.querySelector('#open-panel');
    return b && !b.disabled && b.getClientRects().length ? b.textContent.trim() : '';
  });
  assert.equal(button, 'Open beside the page');
  if (!isFirefox) {
    const path = `panel/panel.html?tab=${tab}`;
    const told = async (id) => (await chrome.sidePanel.getOptions({ tabId: id })).path === `panel/panel.html?tab=${id}`;
    await until(h.bg, told, tab);
    const calls = await h.bg((id) => {
      const real = chrome.sidePanel.open;
      const out = [];
      chrome.sidePanel.open = async (o) => out.push(o);
      globalThis.JTFBackground.openPanel({ id });
      chrome.sidePanel.open = real;
      return out; // whatever it opened later isn’t in it
    }, tab);
    assert.deepEqual(calls, [{ tabId: tab }]);
    assert.equal(await h.bg(async (id) => (await chrome.sidePanel.getOptions({ tabId: id })).path, tab), path);
  }
  const keys = await h.bg(async () => (await globalThis.JTF.api.commands.getAll()).map((c) => c.name));
  assert.ok(keys.includes('open-panel'));
  await popup.close();
  await page.close();
});
