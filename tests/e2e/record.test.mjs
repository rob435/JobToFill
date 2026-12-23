// End-to-end: a copy of what you sent (lib/record.js), from the form to the Applications page. An application in two
// steps, filled by the rules and the mock AI and changed by hand; the test presses the page's own Next and Submit. What is
// kept is read from storage, what the AI is sent for the next employer from its requests. (Chromium: Playwright's pages.)
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch, PROFILE, RESUME_PDF, text, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

const only = { skip: isFirefox && 'uses Playwright page APIs' };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HIS =
  'I play chess at county level, and pricing a position with too little time is the part of it I like the most.';
const PROJECT =
  'I wrote a small engine in Rust that settles arguments about our five-a-side league, and I would test it sooner.';
const NEW =
  'I would let me undo the last thing I pressed, everywhere, because that is what makes people brave enough to try.';

let h;
let ai;
let profileId;

before(async () => {
  if (isFirefox) return;
  ai = await mockAi();
  h = await launch();
  profileId = await h.setProfile({ ...PROFILE, customAnswers: [] });
  await h.bg(
    async ([id, dataUrl, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(id, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('k');
    },
    [profileId, RESUME_PDF, ai.url],
  );
});
after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});
beforeEach(async () => {
  if (isFirefox) return;
  await h.bg(async () => {
    const { store } = globalThis.JTF;
    await store.clearHistory();
    await store.saveSettings({ keepSent: null });
    await store.setTidy({ copiesAsked: [] });
    await chrome.storage.local.set({ answers: [], letters: [] });
  });
});

const log = () => h.bg(() => globalThis.JTF.store.getHistory());
const settings = () => h.settings();
/** Everything stored but the person's own profile, as text. */
const stored = (area) =>
  h.bg(async (name) => {
    const all = await chrome.storage[name].get(null);
    delete all.profiles;
    return JSON.stringify(all);
  }, area);
const copies = () => h.bg(async () => Object.values(await globalThis.JTF.store.getRecords()));
const inMemory = () => h.bg(async () => Object.values(await globalThis.JTF.store.getCopies()));

/** Fill the step a page shows, and wait for the AI's answers and the log. */
async function filled(page) {
  const tab = await h.tabId(page);
  // (A job sent before is asked about first: he goes again.)
  const { ask } = await h.fill(page);
  if (ask) await h.handler('jtf:fill', page, { before: 'before-anyway' });
  await until(
    h.bg,
    async (id) => {
      const { run } = await globalThis.JTFBackground.handlers['jtf:ai-status']({ tabId: id });
      return (!run || run.status !== 'running') && (await globalThis.JTF.store.getHistory()).length > 0;
    },
    tab,
    20000,
  );
}

/**
 * The toast a page shows: { words, buttons: { label: node } }, or null. It is in a closed shadow root, which only the
 * browser's own inspector reads.
 */
async function toast(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const inside = (n) => [...(n.shadowRoots || []), ...(n.children || [])];
    const find = (n, ok) => (ok(n) ? n : inside(n).reduce((hit, c) => hit || find(c, ok), null));
    const textOf = (n) => (n.nodeType === 3 ? n.nodeValue : inside(n).map(textOf).join(''));
    const all = (n, ok) => [...(ok(n) ? [n] : []), ...inside(n).flatMap((c) => all(c, ok))];
    const host = find(root, (n) => n.nodeName === 'JOBTOFILL-UI');
    const box = host && find(host, (n) => (n.attributes || []).includes('status'));
    if (!box) return null;
    const buttons = all(box, (n) => n.nodeName === 'BUTTON').map((n) => [textOf(n), n.backendNodeId]);
    return { words: textOf(box), buttons: Object.fromEntries(buttons) };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Once the page shows a toast with these words in it. */
async function toasted(page, words) {
  let last = null;
  for (let i = 0; i < 100; i++) {
    last = await toast(page).catch(() => null);
    if (last && last.words.includes(words)) return last;
    await wait(100);
  }
  throw new Error(`No toast saying ${words}: ${JSON.stringify(last)}`);
}

/** Press a toast's button where it is, as a person does. */
async function answer(page, name) {
  await wait(300); // it slides in
  const { buttons } = await toast(page);
  const cdp = await page.context().newCDPSession(page);
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: buttons[name] });
  const [x1, y1, , , x2, y2] = model.content;
  await page.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
  await cdp.detach();
}

/** An application as far as its last button: both steps filled. */
async function begun(file, host) {
  const page = await h.open(file, host);
  await filled(page);
  await page.click('#go');
  await page.waitForSelector('#motive');
  await filled(page);
  return page;
}

/** A whole one (`page`: begun before): `edit(page)` on the second step, then the page's own Submit. */
async function applied(file, { host, edit = null, page = null } = {}) {
  page = page || (await begun(file, host));
  if (edit) await edit(page);
  await page.click('#go');
  await page.waitForFunction(() => /has been submitted/.test(document.body.innerText));
  return page;
}

/** His own words over one draft typed in a box, over another in the rich text editor. */
async function inHisWords(page) {
  assert.ok((await value(page, '#motive')).length > 80, 'the AI answered it');
  await page.fill('#motive', HIS);
  await page.click('#project');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(PROJECT);
  await page.click('#role'); // out of the editor, which says nothing of being left
}

/** The Applications page: its rows as text, and what is asked at its top. */
async function applications() {
  const { page } = await h.extPage('tracker/tracker.html');
  await page.waitForSelector('#page:not([hidden])');
  return page;
}

test(
  'sent: his own words, no gender anywhere, kept once he says so; found, read and deleted on Applications',
  only,
  async () => {
    const page = await applied('sent/steps.html', { edit: inHisWords });
    const asked = await toasted(page, 'Keep a copy of what you send?');
    assert.deepEqual(Object.keys(asked.buttons).slice(-2), ['Keep copies', 'No thanks']);
    assert.equal(await h.bg(() => globalThis.JTFBackground.appliedTabs && 1), 1);
    // Until he answers, only the browser's memory has it.
    assert.deepEqual(await copies(), []);
    assert.doesNotMatch(await stored('local'), /five-a-side/);
    assert.equal((await inMemory()).length, 1);
    await answer(page, 'Keep copies');
    await toasted(page, 'Kept with this application');
    const [copy] = await copies();
    const by = Object.fromEntries(copy.answers.map((a) => [a.question, a]));
    assert.equal(by['Why would you like to spend a summer at Northmoor Capital?'].value, HIS);
    assert.equal(by['Why would you like to spend a summer at Northmoor Capital?'].by, 'edited');
    assert.deepEqual(
      [by['Describe a project you are proud of'].value, by['Describe a project you are proud of'].by],
      [PROJECT, 'edited'],
    );
    assert.equal(by['What would you change about the last product you used?'].by, 'ai');
    assert.equal(by.University.value, 'University of Cambridge', 'the first step too');
    assert.equal(by['Do you need a visa to work in the UK?'].local, true);
    assert.deepEqual(
      [copy.company, copy.role, copy.files],
      ['Northmoor Capital', 'Quantitative Research Intern', ['ada_cv.pdf']],
    );
    assert.match(copy.posting.text, /Haskell is welcome/);
    assert.ok(copy.sentAt && copy.left >= 2, `left ${copy.left}`);
    for (const area of ['local', 'session']) assert.doesNotMatch(await stored(area), /Female/, area);
    assert.doesNotMatch(await stored('local'), /\b94105\b|1 Market St/, 'nor the address');
    assert.equal((await settings()).keepSent, true);
    await page.close();

    const list = await applications();
    assert.equal(await list.isVisible('#copies'), false);
    assert.equal(await text(list, '.copy-link button'), 'What you sent');
    // Found by what was sent, with the sentence; not by what only the job said.
    await list.fill('#search', 'chess');
    await list.waitForSelector('.found mark');
    assert.match(await text(list, '.found'), /I play chess at county level/);
    await list.fill('#search', 'haskell');
    await list.waitForSelector('#empty:not([hidden])');
    await list.fill('#search', '');
    await list.click('.copy-link button');
    await list.waitForSelector('.copy[open] article');
    const shown = await list.$eval('.copy', (el) => el.innerText);
    assert.match(shown, /^What you sent\s+\d+ \w+, \d\d:\d\d · \d+ answers/);
    assert.ok(
      shown.includes(HIS) && shown.includes(PROJECT) && shown.includes('your words') && shown.includes('AI, unchanged'),
    );
    assert.match(shown, /\d+ more answers? not kept\. Diversity, health, legal and ID answers/);
    assert.doesNotMatch(shown, /Female/);
    // Read as a whole: its folded parts open, and stay open when the page is drawn again.
    await list.click('.copy .part >> text=The job as it was advertised');
    assert.match(await text(list, '.copy .part[open] .prose'), /trades systematically/);
    await h.bg(() => globalThis.JTF.store.setTidy({ ranAt: Date.now() }));
    await wait(400);
    assert.equal(await list.locator('.copy .part[open]').count(), 1);
    // Deleted, back with Undo, deleted.
    await list.click('text=Delete this copy');
    await list.waitForFunction(() => !document.querySelector('.copy-link'));
    assert.deepEqual([await copies(), (await log())[0].copy], [[], undefined]);
    await list.click('#note >> text=Undo');
    await list.waitForSelector('.copy-link');
    assert.equal((await copies())[0].answers.length, copy.answers.length);
    await list.click('text=Delete this copy');
    await list.waitForFunction(() => !document.querySelector('.copy-link'));
    assert.deepEqual(await copies(), []);
    assert.doesNotMatch(await stored('session'), /"copy:/);
    await list.close();
  },
);

test('sent: the next employer’s form draws on his wording, and not on the draft he rewrote', only, async () => {
  await h.setSettings({ keepSent: true });
  let draft = '';
  const page = await applied('sent/steps.html', {
    edit: async (p) => {
      draft = await p.$eval('#project', (el) => el.innerText.trim());
      await inHisWords(p);
      await typeInto(p, '#change', '');
      await p.fill('#change', NEW);
    },
  });
  await until(h.bg, async () => ((await globalThis.JTF.store.getHistory())[0].copy || {}).sentAt > 0);
  assert.equal(await toast(page).then((t) => !!t && /Keep a copy/.test(t.words)), false, 'he has said already');
  await page.close();
  assert.ok(draft.length > 80);

  ai.calls.length = 0;
  const next = await h.open('sent/steps.html?firm=Halden+Partners&role=Trading+Intern', '127.0.0.1');
  await filled(next);
  await next.click('#go');
  await next.waitForSelector('#motive');
  await filled(next);
  const said = ai.calls.filter((c) => c.kind.startsWith('answers')).map((c) => JSON.stringify(c.json));
  assert.ok(said.length);
  const all = said.join('\n');
  assert.ok(all.includes('five-a-side league') && all.includes('chess at county level'));
  assert.ok(!all.includes(JSON.stringify(draft).slice(1, 60)), 'the draft he rewrote is nowhere in it');
  await next.close();
});

test(
  'sent: once more, the copy is of what went first and says what the other said; weeks later, each has its own',
  only,
  async () => {
    await h.setSettings({ keepSent: true });
    const send = async (words, ready, from) => {
      const page = await applied('sent/steps.html', { page: from, edit: (p) => p.fill('#motive', words) });
      await until(h.bg, ready);
      await page.close();
    };
    const motive = (list) => list.find((a) => /Why would you like/.test(a.question)).value;
    // One application, its form open in two tabs.
    const tabs = [await begun('sent/steps.html'), await begun('sent/steps.html')];
    await send(HIS, async () => ((await globalThis.JTF.store.getHistory())[0].copy || {}).sentAt > 0, tabs[0]);
    /** All that has a date in the log, this much earlier. */
    const ago = (ms) =>
      h.bg(async (by) => {
        const { store } = globalThis.JTF;
        const back = (at) => at - by;
        await store.updateHistory((list) =>
          list.map((a) => ({
            ...a,
            date: back(a.date),
            updatedAt: back(a.updatedAt),
            events: (a.events || []).map((e) => ({ ...e, at: back(e.at) })),
          })),
        );
        await store.stampRecords();
      }, ms);
    await ago(5 * 60e3);
    const [first] = await copies();
    // The same sitting, in the other tab.
    await send(NEW, async () => Object.values(await globalThis.JTF.store.getRecords()).some((r) => r.later), tabs[1]);
    const [one, ...rest] = await copies();
    assert.deepEqual([rest.length, (await log()).length], [0, 1]);
    assert.deepEqual([motive(one.answers), one.sentAt, one.answers], [HIS, first.sentAt, first.answers]);
    assert.deepEqual([one.later.length, motive(one.later[0].answers)], [1, NEW]);

    const list = await applications();
    await list.click('.copy-link button');
    await list.waitForSelector('.copy[open] article');
    await list.click('summary:has-text("Sent again on")');
    assert.match(await text(list, 'details[open].part'), /what was different.*undo the last thing I pressed/s);
    await list.close();

    await ago(40 * 86400000);
    const [before] = await copies();
    await send(PROJECT, async () => {
      const [two] = await globalThis.JTF.store.getHistory();
      return (two.copy || {}).sentAt > Date.now() - 60000;
    });
    const [second, went] = await log();
    assert.equal(second.again || went.id, went.id);
    const all = Object.fromEntries((await copies()).map((c) => [c.id, c]));
    assert.deepEqual(all[went.id], before);
    assert.deepEqual([motive(all[second.id].answers), all[second.id].later], [PROJECT, undefined]);
  },
);

test('sent: No thanks lets it go, and nothing of a later one is kept', only, async () => {
  const page = await applied('sent/steps.html', { edit: inHisWords });
  await toasted(page, 'Keep a copy of what you send?');
  await answer(page, 'No thanks');
  await toasted(page, 'No copies are kept');
  assert.deepEqual([await copies(), await inMemory()], [[], []]);
  assert.doesNotMatch(await stored('local'), /five-a-side/);
  await page.close();
  await (await applied('sent/steps.html?firm=Halden+Partners', { edit: inHisWords })).close();
  assert.deepEqual([await copies(), await inMemory()], [[], []]);
  const list = await applications();
  assert.deepEqual([await list.isVisible('#copies'), await list.locator('.copy-link').count()], [false, 0]);
  await list.close();
});

test(
  'sent: not answered on the page, the question waits at the top of Applications; the form the page emptied is whole',
  only,
  async () => {
    const page = await applied('sent/steps.html?then=empty', { edit: inHisWords });
    await toasted(page, 'Keep a copy of what you send?');
    await page.close();
    const list = await applications();
    await list.waitForSelector('#copies:not([hidden])');
    assert.match(await text(list, '#copies'), /^Keep a copy of what you send\?Your answers and letter,/);
    await list.click('#copies >> text=Keep copies');
    await list.waitForSelector('.copy-link button');
    assert.equal(await list.isVisible('#copies'), false);
    const [copy] = await copies();
    assert.ok(copy.answers.some((a) => a.value === HIS) && copy.answers.length > 8, `${copy.answers.length} answers`);
    await list.close();
  },
);

test('sent: what’s in it so far, until he says he sent it', only, async () => {
  await h.setSettings({ keepSent: true });
  const page = await h.open('sent/steps.html');
  await filled(page);
  await page.click('#go');
  await page.waitForSelector('#motive');
  await until(h.bg, async () => !!(await globalThis.JTF.store.getHistory())[0].copy);
  const list = await applications();
  assert.equal(await text(list, '.copy-link button'), 'What’s in it so far');
  // The rest of it, as the page is left for another.
  await filled(page);
  await page.goto(h.url('sent/near-privacy.html'));
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].copy.answers > 7);
  await list.click('text=I sent it');
  await list.waitForFunction(() => document.querySelector('.copy-link button')?.textContent === 'What you sent');
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].copy.sentAt > 0);
  // Taken back, it was not sent, and its copy says so.
  await list.click('#note >> text=Undo');
  await list.waitForFunction(() => document.querySelector('.copy-link button')?.textContent === 'What’s in it so far');
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].copy.sentAt === 0);
  await list.close();
});

test('sent: on a page slow to read, each step is read as it is left all the same', only, async () => {
  await h.setSettings({ keepSent: true });
  const page = await h.open('sent/steps.html');
  const cdp = await page.context().newCDPSession(page);
  const press = async () => {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
    await page.click('#go');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  };
  await filled(page);
  await press();
  await page.waitForSelector('#motive');
  await filled(page);
  await page.fill('#motive', HIS);
  await press();
  await page.waitForFunction(() => /has been submitted/.test(document.body.innerText));
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].copy.sentAt > 0);
  const [copy] = await copies();
  assert.ok(
    copy.answers.some((a) => a.value === HIS),
    copy.answers.map((a) => a.question).join(' | '),
  );
  await page.close();
});

test('sent: read, copied and downloaded with the keyboard; the letter as it went, not as it is now', only, async () => {
  const letter = 'Dear Halden Partners,\n\nI would like to join the markets desk.\n\nYours sincerely,\nAda Lovelace';
  await h.setSettings({ keepSent: true });
  await h.bg(
    async ([text, dataUrl, id]) => {
      const { store } = globalThis.JTF;
      const at = Date.now() - 86400000;
      const pdf = { name: 'Ada_Lovelace_Halden.pdf', type: 'application/pdf', size: 60, dataUrl };
      await chrome.storage.local.set({
        history: [
          {
            id: 'a1',
            date: at,
            url: 'https://jobs.example.com/1',
            host: 'jobs.example.com',
            company: 'Halden Partners',
            role: 'Summer Analyst',
            stage: 'applied',
            events: [{ id: 'e1', kind: 'sent', at, from: 'you' }],
          },
        ],
      });
      await store.saveLetter({ id: 'l1', profileId: id, url: 'https://jobs.example.com/1', text, pdf });
      await store.saveRecord({
        v: 1,
        id: 'a1',
        at,
        company: 'Halden Partners',
        role: 'Summer Analyst',
        left: 0,
        more: 0,
        steps: [],
        files: ['transcript.pdf'],
        posting: null,
        cv: null,
        letter: { id: 'l1', name: 'Ada_Lovelace_Halden.pdf', text },
        answers: [
          {
            question: 'What do you read?',
            value: 'The orders page of any annual report I can find.',
            section: '',
            step: 0,
            kind: 'essay',
            type: '',
            by: 'you',
          },
          {
            question: 'Start date',
            value: '21 June 2027',
            section: 'Practical',
            step: 0,
            kind: 'text',
            type: '',
            by: 'rules',
          },
        ],
      });
    },
    [letter, RESUME_PDF, profileId],
  );
  const list = await applications();
  await list.waitForSelector('.copy-link button');
  const closed = await list.locator('.copy').count();
  await list.focus('.copy-link button');
  await list.keyboard.press('Enter');
  await list.waitForSelector('.copy[open] article');
  // The line stays where the keyboard was, and closes what it opened.
  assert.equal(await list.evaluate(() => document.activeElement.textContent), 'What you sent');
  assert.equal(await list.getAttribute('.copy-link button', 'aria-expanded'), 'true');
  await list.keyboard.press('Enter');
  await list.waitForFunction((n) => document.querySelectorAll('.copy').length === n, closed);
  await list.keyboard.press('Enter');
  await list.waitForSelector('.copy[open] article');
  // The day alone: that it went is his word, not a page's.
  assert.match(await text(list, '.copy > summary'), /^What you sent \d+ \w+ · 2 answers · letter$/);

  await list.evaluate(() => {
    navigator.clipboard.writeText = async (words) => void (globalThis.__copied = words);
  });
  await list.click('text=Copy all');
  await list.waitForSelector('#note:not([hidden])');
  const copied = await list.evaluate(() => globalThis.__copied);
  assert.match(copied, /^Halden Partners.*\nSent \d+ \w+\n\n\nWhat do you read\?\n\nThe orders page/);
  assert.match(copied, /Details and choices\n\nStart date: 21 June 2027\n\n\nCover letter\n\nDear Halden Partners,/);
  assert.match(copied, /Other files\n\n- transcript\.pdf$/);

  const saved = async () => {
    const [file] = await Promise.all([list.waitForEvent('download'), list.click('text=Download the letter')]);
    return file.suggestedFilename();
  };
  assert.equal(await saved(), 'Ada_Lovelace_Halden.pdf');
  // Changed since in the studio: what is downloaded is what went, and it says why it isn't a PDF.
  await h.bg(() => globalThis.JTF.store.saveLetter({ id: 'l1', text: 'Dear Halden Partners,\n\nAnother one.' }));
  assert.equal(await saved(), 'Ada_Lovelace_Halden.txt');
  assert.match(await text(list, '#note'), /Downloaded as text: there is no PDF kept of the letter as it was sent\./);
  await list.close();
});

test('sent: the switch, Delete all copies and Clear log in Settings', only, async () => {
  await h.setSettings({ keepSent: true });
  const form = await applied('sent/steps.html');
  await until(h.bg, async () => ((await globalThis.JTF.store.getHistory())[0].copy || {}).sentAt > 0);
  await form.close();
  const { page } = await h.extPage('options/options.html#history');
  const said = [];
  page.on('dialog', (d) => {
    said.push(d.message());
    return d.accept();
  });
  await page.waitForSelector('[name=keepSent]');
  assert.equal(await page.isChecked('[name=keepSent]'), true);
  await page.click('[name=keepSent]');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).keepSent === false);
  assert.equal((await copies()).length, 1, 'off keeps what is there');
  await page.click('text=Delete all copies');
  await until(h.bg, async () => !(await globalThis.JTF.store.recordIds()).length);
  assert.equal((await log()).length, 1);
  await page.waitForFunction(
    () => ![...document.querySelectorAll('button')].some((b) => b.textContent === 'Delete all copies'),
  );
  await page.click('[name=keepSent]');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).keepSent === true);
  await h.bg(async () => {
    const { store } = globalThis.JTF;
    const [app] = await store.getHistory();
    await store.saveRecord({
      v: 1,
      id: app.id,
      at: Date.now(),
      answers: [{ question: 'Q', value: 'A', step: 0 }],
      steps: [],
    });
  });
  await page.reload();
  await page.click('text=Clear log');
  await until(h.bg, async () => !(await globalThis.JTF.store.getHistory()).length);
  assert.deepEqual(await copies(), []);
  assert.deepEqual(said, [
    'Delete the copy of what you sent? Your applications stay in the log.',
    'Clear the application log, old attempts included, and the copies kept with it?',
  ]);
  // With the log off there is nothing to keep a copy with.
  await h.setSettings({ logApplications: false });
  await page.reload();
  await page.waitForSelector('[name=keepSent]');
  assert.equal(await page.isDisabled('[name=keepSent]'), true);
  assert.match(await page.innerText('main'), /Needs the application log, which is off/);
  await h.setSettings({ logApplications: true });
  await page.close();
});
