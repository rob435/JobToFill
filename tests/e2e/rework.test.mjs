// End-to-end: one written answer changed beside the page (panel/rework.js). Said differently by the AI, seen, and put in
// only when "Use this" is pressed; typed over by hand with no key at all; and what is said when the page has moved on:
// something else in the box, the box gone, drawn again, or emptied after it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, PROFILE, RESUME_PDF, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let ai;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const WHY = "Why do you want to join Acme Capital's Rates desk? (150 words max)";
const MINE =
  'I want to join Acme Capital because I like how a rates desk works. At Analytical Engines I built a reconciliation tool in Python that checks trades every night. I would like to learn how swaps and gilts are priced, and I would bring the same care to it.';

before(async () => {
  ai = await mockAi();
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

/** What the editor shows, read from the panel's page; null: none is open. */
function editor() {
  const at = document.querySelector('.rework');
  if (!at) return null;
  const shown = (n) => !!n && n.getClientRects().length > 0;
  const say = (sel) => {
    const n = at.querySelector(sel);
    return shown(n) ? n.textContent.trim() : '';
  };
  const li = at.closest('.ask-row');
  return {
    text: at.querySelector('.rw-box').value,
    typing: document.activeElement === at.querySelector('.rw-box'),
    count: say('.rw-edit .rw-count'),
    warn: at.querySelector('.rw-edit .rw-count').classList.contains('warn'),
    said: [...at.querySelectorAll('.rw-edit .rw-doubt')].filter(shown).map((n) => n.textContent),
    buttons: [...at.querySelectorAll('button')].filter(shown).map((b) => b.textContent),
    aims: say('.rw-asks > .help'),
    off: say('.rw-edit > .help'),
    fresh: say('.rw-new .rw-text'),
    doubts: [...at.querySelectorAll('.rw-new .rw-doubt')].filter(shown).map((n) => n.textContent),
    busy: say('.rw-busy span'),
    note: say('.rw-note'),
    who: li.querySelector('.who').textContent.trim(),
  };
}

/** The panel for a page's tab, with the row that asks `question` open and its answer being changed. */
async function editing(page, question, { open = true } = {}) {
  const tab = await h.tabId(page);
  const p = await h.extPage(`panel/panel.html?tab=${tab}`);
  const row = (q) =>
    [...document.querySelectorAll('.ask-row')].find((li) => li.querySelector('.q').firstChild.textContent === q);
  const inRow = (fn, arg) =>
    p.call(new Function('args', `const row = ${row}; return (${fn})(row(args[0]), args[1]);`), [question, arg]);
  await until(p.call, new Function('q', `const row = ${row}; return !!row(q);`), question);
  const me = {
    tab,
    p,
    see: () => p.call(editor),
    row: inRow,
    /** Open the row, its group first when that is folded. */
    open: () =>
      inRow((li) => {
        if (!li.getClientRects().length) li.closest('.group').querySelector('.fold').click();
        li.querySelector('.ask').click();
      }),
    async once(ok, what, timeout = 15000) {
      for (const deadline = Date.now() + timeout; ; await wait(60)) {
        const now = await p.call(editor);
        if (ok(now)) return now;
        if (Date.now() > deadline) throw new Error(`Never ${what}: ${JSON.stringify(now, null, 1)}`);
      }
    },
    press: (words) =>
      p.call((w) => {
        const shown = (n) => n.getClientRects().length > 0;
        const b = [...document.querySelectorAll('.rework button')].find((x) => shown(x) && x.textContent === w);
        if (!b) throw new Error(`No button “${w}”`);
        b.click();
      }, words),
    type: (text) =>
      p.call((t) => {
        const box = document.querySelector('.rw-box');
        box.value = t;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }, text),
    /** The person's own line, sent with Enter. */
    say: (text) =>
      p.call((t) => {
        const box = document.querySelector('.rw-line input');
        box.value = t;
        box.form.requestSubmit();
      }, text),
    key: (key) =>
      p.call((k) => {
        const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(event);
      }, key),
    change: () => inRow((li) => li.querySelector('.acts [aria-expanded]').click()),
    close: () => p.close(),
  };
  if (open) {
    await me.open();
    await me.change();
    await me.once((e) => e && (e.off || e.buttons.includes('Rewrite') || !e.text), 'opened the editor');
  }
  return me;
}

const asks = () => ai.calls.filter((c) => c.kind === 'answers');
const lastAsked = () => {
  const words = ({ content }) => (Array.isArray(content) ? content.map((c) => c.text).join('') : content);
  const texts = asks().map((c) => words(c.json.messages.at(-1)));
  const text = texts.filter((t) => t.includes('QUESTIONS:')).at(-1); // not what a fix is asked with
  return JSON.parse(text.slice(text.lastIndexOf('QUESTIONS:') + 10));
};
/** The page's own ear on its box: how often it heard a change; and on the button that would send it. */
const listen = (page) =>
  page.$eval('body', () => {
    window.heard = 0;
    window.sent = 0;
    document.querySelector('#why').addEventListener('input', () => window.heard++);
    document.querySelector('form').addEventListener('submit', (e) => (e.preventDefault(), window.sent++));
  });
const heard = (page) => page.$eval('body', () => window.heard);
const saved = () => h.bg(async () => (await globalThis.JTF.store.getAnswers()).flatMap((e) => e.items));
const over = async (tab) => {
  const run = await globalThis.JTFBackground.runStatus(tab);
  return !!run && run.state !== 'running';
};

test('Shorter: seen first, put in only when it is used, yours from then on, and Undo has what was there', async () => {
  const page = await h.open('ai-questions.html?shorter');
  await typeInto(page, '#why', MINE);
  await listen(page);
  const e = await editing(page, WHY);
  const at = await e.see();
  assert.equal(at.text, MINE);
  assert.equal(at.typing, true, 'the keyboard is in the box');
  assert.equal(at.count, '49 words · asks for 150');
  assert.equal(at.warn, false);
  assert.deepEqual(at.buttons, ['Shorter', 'Another example', 'Rewrite'], 'nothing doubted, so nothing to take out');
  assert.equal(at.aims, 'Shorter aims for about 33 words.');

  const before = asks().length;
  await e.press('Shorter');
  const made = await e.once((x) => x && x.fresh, 'showed the new version');
  assert.equal(made.fresh.split(/\s+/).length, 33);
  assert.equal(await value(page, '#why'), MINE, 'the page has what it had');
  assert.equal(await heard(page), 0);
  // One question, the page's own; never the rest of the form.
  assert.equal(asks().length, before + 1);
  const sent = lastAsked();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].question, WHY);
  assert.equal(sent[0].revise.now, MINE);
  assert.match(sent[0].revise.change, /^Make it shorter: about 33 words\./);
  assert.deepEqual(made.buttons, ['Use this', 'Try again', 'Keep the old one']);

  // Turned down: the old one is back, and the page still hasn't been touched.
  await e.press('Keep the old one');
  assert.equal((await e.once((x) => !x.fresh, 'went back')).text, MINE);
  await e.press('Another example');
  await e.once((x) => x.fresh, 'gave another example');
  await e.press('Try again');
  await e.once((x) => x.busy, 'asked again');
  await e.once((x) => x.fresh, 'gave another');
  assert.match(lastAsked()[0].revise.again, /I used Python too\.$/, 'it knows the one turned down');
  await e.press('Keep the old one');

  await e.press('Shorter');
  await e.once((x) => x.fresh, 'showed it once more');
  await e.press('Use this');
  const done = await e.once((x) => /next time/.test(x.note), 'said it is in');
  assert.equal(
    done.note,
    'In the form. It’s yours now: JobToFill won’t change it. Saved with your answers for next time.',
  );
  assert.equal(await value(page, '#why'), made.fresh);
  assert.ok((await heard(page)) > 0, 'the page heard it');
  assert.equal(done.text, made.fresh);
  assert.equal((await e.once((x) => x.who === 'you', 'said whose it is')).note, done.note);
  assert.deepEqual(
    (await saved()).filter((i) => i.question === WHY).map((i) => [i.value, i.basis]),
    [[made.fresh, 'yours']],
  );

  // Filled again, with "write over what is there" on: it is left as it is.
  await h.bg(() => globalThis.JTF.store.saveSettings({ overwrite: true }));
  await h.bg((id) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true }), e.tab);
  await until(h.bg, over, e.tab, 60000);
  await h.bg(() => globalThis.JTF.store.saveSettings({ overwrite: false }));
  assert.equal(await value(page, '#first_name'), 'Ada');
  assert.equal(await value(page, '#why'), made.fresh);
  await h.handler('jtf:undo', page);
  assert.equal(await value(page, '#why'), MINE, 'the page’s Undo has what was there at first');
  assert.equal(await page.$eval('body', () => window.sent), 0);
  await page.close();
  await e.close();
});

test('an answer over its limit says so; Shorter keeps to it, and the AI’s own draft is moved out by the new one', async () => {
  const page = await h.open('ai-questions.html?draft');
  await h.bg(
    (id) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true }),
    await h.tabId(page),
  );
  await until(h.bg, over, await h.tabId(page), 60000);
  const draft = await value(page, '#why');
  assert.match(draft, /^I want to join Acme Capital/);
  const e = await editing(page, WHY);
  assert.match((await e.see()).who, /^AI/);
  // By hand, on top of the AI's: over the limit.
  const long = `${draft} ${'I read about swaps every week. '.repeat(20)}`.trim();
  await e.type(long);
  const typed = await e.see();
  assert.equal(typed.warn, true, typed.count);
  assert.match(typed.count, / · asks for 150$/);
  assert.equal(typed.aims, 'Shorter aims for 150 words.');
  await e.press('Shorter');
  const made = await e.once((x) => x.fresh, 'showed the new version');
  assert.equal(made.fresh.split(/\s+/).length, 135, 'a little under, so that it fits');
  assert.equal(await value(page, '#why'), draft);
  await e.press('Use this');
  await e.once((x) => /next time/.test(x.note), 'said it is in');
  assert.equal(await value(page, '#why'), made.fresh);
  const list = await saved();
  assert.deepEqual(
    [draft, made.fresh].map((v) => list.filter((i) => i.value === v).length),
    [0, 1],
    'one answer to the question, the one that is in',
  );
  await page.close();
  await e.close();
});

test('your own line: a figure only it gives goes in with the doubt, and a fact you haven’t given is asked for', async () => {
  const page = await h.open('ai-questions.html?line');
  await typeInto(page, '#why', MINE);
  const e = await editing(page, WHY);
  await e.say('use the Goldman internship instead');
  const missing = await e.once((x) => x.note, 'said what is missing');
  assert.equal(
    missing.note,
    'Your material doesn’t say anything about a Goldman internship. Add it to Settings › Your story, or type it above.',
  );
  assert.equal(missing.text, MINE);
  assert.equal(missing.typing, true, 'back in the box');
  await e.say('say I led 12 people');
  const made = await e.once((x) => x.fresh, 'showed the new version');
  assert.match(made.fresh, /I led 12 people\.$/);
  assert.deepEqual(made.doubts, ['Check this is true: 12 isn’t in your material']);
  await e.press('Use this');
  const used = await e.once((x) => /next time/.test(x.note), 'said it is in');
  assert.match(await value(page, '#why'), /I led 12 people\.$/);
  // Doubted still, so it can be taken out again; and what is asked to go is named.
  assert.ok(used.buttons.includes('Take out what I can’t prove'));
  await e.press('Take out what I can’t prove');
  await e.once((x) => !x.busy, 'came back');
  assert.match(lastAsked()[0].revise.change, /12 isn’t in your material/);
  await page.close();
  await e.close();
});

test('by hand, with no key: nothing is sent, and it goes in when you say so', async () => {
  const page = await h.open('ai-questions.html?hand');
  await h.bg(() => globalThis.JTF.store.setAiKey(''));
  await h.bg(() => globalThis.JTF.store.saveSettings({ ai: { provider: 'anthropic' } }));
  try {
    await typeInto(page, '#why', MINE);
    const calls = ai.calls.length;
    const e = await editing(page, WHY);
    const at = await e.see();
    assert.deepEqual(at.buttons, ['Settings › Cover letters & AI'], 'no button that would do nothing');
    assert.equal(at.off, 'To have it rewritten, add an AI key in Settings › Cover letters & AI.');
    const own = `${MINE} I run a [society name] reading group.`;
    await e.type(own);
    const typed = await e.once((x) => x.said.length, 'checked what was typed');
    assert.deepEqual(typed.said, ['“[society name]” still has to be filled in']);
    assert.ok(typed.buttons.includes('Put it in the form'));
    assert.equal(await value(page, '#why'), MINE);
    const fixed = own.replace('[society name]', 'markets');
    await e.type(fixed);
    await e.once((x) => !x.said.length, 'checked it again');
    await e.press('Put it in the form');
    const done = await e.once((x) => /next time/.test(x.note), 'said it is in');
    assert.equal(await value(page, '#why'), fixed);
    assert.ok(!done.buttons.includes('Put it in the form'));
    assert.equal(ai.calls.length, calls);
    // Yours: the next time the AI writes, this is your word.
    const bank = await h.bg(async () => {
      const { store } = globalThis.JTF;
      return store.answerBank((await store.getActive()).profile.id);
    });
    assert.deepEqual(
      bank.filter((b) => b.answer === fixed).map((b) => b.own),
      [true],
    );
    // Escape gives the keyboard back to the button that opened it.
    await e.key('Escape');
    assert.equal(await e.see(), null);
    assert.equal(await e.p.call(() => document.activeElement.textContent), 'Change it here');
    await page.close();
    await e.close();
  } finally {
    await h.bg(async (base) => {
      const { store } = globalThis.JTF;
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('k');
    }, ai.url);
  }
});

test('the box changed meanwhile: neither is lost, whichever you take', async () => {
  const page = await h.open('ai-questions.html?changed');
  await typeInto(page, '#why', MINE);
  const e = await editing(page, WHY);
  await e.press('Shorter');
  const made = await e.once((x) => x.fresh, 'showed the new version');
  await page.$eval('#why', (el) => (el.value = 'The page wrote this.')); // with no word of it, as a script does
  await e.press('Use this');
  const said = await e.once((x) => x.note, 'said it changed');
  assert.match(said.note, /^The form has something else in this box now\./);
  assert.ok(said.buttons.includes('Load it') && said.buttons.includes('Replace it anyway'));
  assert.equal(await value(page, '#why'), 'The page wrote this.');
  await e.press('Load it');
  const loaded = await e.once((x) => !x.note, 'loaded it');
  assert.equal(loaded.text, 'The page wrote this.');
  await e.type(made.fresh);
  await page.$eval('#why', (el) => (el.value = 'And now this.'));
  await e.press('Put it in the form');
  await e.once((x) => x.note, 'said it changed again');
  await e.press('Replace it anyway');
  await e.once((x) => /^In the form/.test(x.note), 'put it in');
  assert.equal(await value(page, '#why'), made.fresh);
  await page.close();
  await e.close();
});

test('the page draws the box again: what you typed goes on with it; gone for good, it can be copied', async () => {
  const page = await h.open('ai-questions.html?redraw');
  await typeInto(page, '#why', MINE);
  const e = await editing(page, WHY);
  const mine = `${MINE} And one more thing.`;
  await e.type(mine);
  await page.$eval('#why', (el) => {
    const next = el.cloneNode(true);
    next.value = el.value;
    el.replaceWith(next);
  });
  await e.press('Put it in the form');
  await e.once((x) => x && /^In the form/.test(x.note), 'put it in');
  assert.equal(await value(page, '#why'), mine);

  await e.press('Shorter');
  const made = await e.once((x) => x.fresh, 'showed a new version');
  await page.$eval('#why', (el) => {
    document.querySelector('label[for=why]').remove();
    el.remove();
  });
  await e.press('Use this');
  const gone = await e.once((x) => /no longer/.test(x.note), 'said it is gone');
  assert.equal(gone.note.replace(/Copy.*$/, ''), 'This question is no longer on the page.');
  assert.ok(gone.buttons.includes('Copy'));
  assert.equal(gone.fresh, made.fresh, 'still there to read');
  await page.close();
  await e.close();
});

test('a page that cuts what it is given: the panel shows what the box holds, and says so', async () => {
  const page = await h.open('ai-questions.html?cut');
  await typeInto(page, '#why', 'I like how a rates desk works.');
  await page.$eval('#why', (el) =>
    el.addEventListener('input', () => {
      if (el.value.length > 80) el.value = el.value.slice(0, 80);
    }),
  );
  const e = await editing(page, WHY);
  await e.type(MINE);
  await e.press('Put it in the form');
  const done = await e.once((x) => x.note, 'said what became of it');
  const held = await value(page, '#why');
  assert.equal(held, MINE.slice(0, 80));
  assert.match(done.note, /^In the form, as far as the box takes: its first \d+ characters\. It’s yours now/);
  assert.equal(done.text, held.trim());
  await page.close();
  await e.close();
});

test('emptied by the page afterwards, the new answer goes back, never the one before it', async () => {
  const page = await h.open('emptied.html?with=notes');
  await h.bg(
    (id) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId: id, check: true, ai: true }),
    await h.tabId(page),
  );
  await until(h.bg, over, await h.tabId(page), 60000);
  const NOTES = 'Anything else you would like us to know?';
  const e = await editing(page, NOTES);
  await e.type('I can start in June.');
  await e.press('Put it in the form');
  await e.once((x) => /^In the form/.test(x.note), 'put it in');
  await e.type('I can start in July.');
  await e.press('Put it in the form');
  await e.once((x) => /^In the form/.test(x.note) && x.text === 'I can start in July.', 'put it in again');
  await page.$eval('#notes', (el) => {
    const next = el.cloneNode(true);
    next.value = '';
    el.replaceWith(next);
  });
  await until(
    (fn) => page.$eval('#notes', fn),
    () => document.querySelector('#notes').value === 'I can start in July.',
  );
  await page.close();
  await e.close();
});

test('a rich-text editor takes it as it takes a fill’s', async () => {
  const page = await h.open('editors.html?rework');
  await h.fill(page);
  const state = async () => JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.equal((await state()).why, 'I love engines.');
  const e = await editing(page, 'Why do you want to work here?');
  assert.equal((await e.see()).text, 'I love engines.');
  await e.type('I love engines.\n\nI have built two of them.');
  await e.press('Put it in the form');
  const done = await e.once((x) => /^In the form/.test(x.note), 'put it in');
  assert.match(done.note, /^In the form\. It’s yours/);
  assert.match((await state()).why, /^I love engines\.\n+I have built two of them\.$/, 'its own model has it');
  assert.equal(await page.$eval('#tiptap', (el) => el.querySelectorAll('p').length >= 2), true);
  await page.close();
  await e.close();
});

test('stopped, or the panel closed, while it is written: the AI is let go of, and nothing is put in', async () => {
  const page = await h.open('ai-questions.html?stop');
  await typeInto(page, '#why', MINE);
  let release;
  ai.gate.answers = new Promise((resolve) => (release = resolve));
  const running = () => h.bg(() => globalThis.JTFBackground.reworks.running.size);
  try {
    const e = await editing(page, WHY);
    await e.press('Shorter');
    const busy = await e.once((x) => x.busy, 'said it is writing');
    assert.equal(busy.busy, 'Rewriting…');
    assert.deepEqual(busy.buttons, ['Stop']);
    assert.equal(await e.p.call(() => document.querySelector('.rw-box').readOnly), true);
    await until(h.bg, () => globalThis.JTFBackground.reworks.running.size === 1);
    await e.press('Stop');
    const after = await e.once((x) => !x.busy, 'stopped');
    assert.deepEqual([after.text, after.note, after.fresh], [MINE, '', '']);
    await until(h.bg, () => globalThis.JTFBackground.reworks.running.size === 0);

    await e.press('Shorter');
    await until(h.bg, () => globalThis.JTFBackground.reworks.running.size === 1);
    await e.close();
    await until(h.bg, () => globalThis.JTFBackground.reworks.running.size === 0);
    release();
    await wait(300);
    assert.equal(await running(), 0);
    assert.equal(await value(page, '#why'), MINE);
  } finally {
    ai.gate.answers = null;
    release();
  }
  await page.close();
});

test('an employer that wants no AI: the length is all that is checked; and an empty box can be written in', async () => {
  const page = await h.open('ai-questions.html?human');
  await page.$eval('h1', (el) =>
    el.insertAdjacentHTML('afterend', '<p>Please do not use AI for any part of this application.</p>'),
  );
  const calls = ai.calls.length;
  const e = await editing(page, WHY, { open: false });
  await e.open();
  assert.equal(await e.row((li) => li.querySelector('.acts [aria-expanded]').textContent), 'Write it here');
  await e.change();
  const at = await e.once((x) => x && x.off, 'said why');
  assert.equal(at.off, 'This employer asks for your own words, so JobToFill only checks the length.');
  assert.deepEqual([at.count, at.buttons], ['0 words · asks for 150', []]);
  await e.type('I led 40 people in Rust.');
  await wait(500);
  assert.deepEqual((await e.see()).said, []);
  await e.press('Put it in the form');
  await e.once((x) => /^In the form/.test(x.note), 'put it in');
  assert.equal(await value(page, '#why'), 'I led 40 people in Rust.');
  assert.equal(ai.calls.length, calls);
  // A list, a tick or a short fact has only "Go to it".
  const others = await e.p.call(() =>
    [...document.querySelectorAll('.ask-row')]
      .filter((li) => li.querySelector('.acts [aria-expanded]'))
      .map((li) => li.querySelector('.q').firstChild.textContent),
  );
  assert.deepEqual(others, [WHY]);
  await page.close();
  await e.close();
});
