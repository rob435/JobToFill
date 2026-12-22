// End-to-end: the last look (lib/lastlook.js, panel/look.js) at an application that takes everything and says nothing is
// wrong. A school the site read wrongly is said with both sides and changed from the panel, as the form itself registers
// it; another employer's name typed into an essay is said within two seconds; “It’s right” holds; the toast after Fill
// this page and Apply for me's end card carry the first thing found; and nothing is ever sent.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { launch, PROFILE, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let ai;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const UCL = 'University College London (UCL)';
const WHY = 'Why do you want to work here? (100 words)';

const CV_LINES = [
  'Ada Lovelace',
  'Education: University College London, BSc Mathematics, 2012 - 2016',
  'Experience: Analytical Engines Inc, Senior Engineer, 2020 - present',
  '- Built a reconciliation tool in Python that checks 40,000 trades a night',
  '- Cut manual checks for the operations team from 3 hours to 20 minutes',
  'Babbage Labs, Engineer, 2016 - 2020',
  '- Wrote data quality tests for the settlement pipeline in SQL',
  '- Explained breaks to traders and engineers every morning',
  'Skills: Python, SQL, Mathematics',
];
/** A CV the letter writer can read. */
async function cvPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV_LINES.forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 18, size: 11, font }));
  return `data:application/pdf;base64,${Buffer.from(await doc.save()).toString('base64')}`;
}

before(async () => {
  ai = await mockAi();
  h = await launch();
  const education = [{ ...PROFILE.education[0], school: 'University College London' }];
  const id = await h.setProfile({ ...PROFILE, education });
  await h.bg(
    async ([profileId, dataUrl, base]) => {
      const { store, api } = globalThis.JTF;
      await store.setDoc(profileId, 'resume', {
        name: 'ada_cv.pdf',
        type: 'application/pdf',
        size: dataUrl.length,
        dataUrl,
      });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('k');
      await store.saveKit(profileId, { minWords: 80 });
      // Last night's application, whose essay is the one to be pasted here.
      const last = { id: 'opt', date: Date.now() - 36e5, url: 'https://optiver.example/apply/9', company: 'Optiver' };
      await api.storage.local.set({ history: [{ ...last, role: 'Trading Intern', filled: 12, profileId }] });
    },
    [id, await cvPdf(), ai.url],
  );
});
after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

/** What the panel's last look shows, read from its page. */
function shown() {
  const box = document.querySelector('#look');
  const text = (n) => (n && !n.hidden ? n.textContent.trim().replace(/\s+/g, ' ') : '');
  return {
    head: text(box.querySelector('.head .name')),
    count: text(box.querySelector('.head .count')),
    subs: [...box.querySelectorAll('h3')].map(text),
    finds: [...box.querySelectorAll('.find:not(.done)')].map((li) => ({
      saw: text(li.querySelector('.saw')),
      should: text(li.querySelector('.should')),
      at: [...li.querySelectorAll('.at')].map(text).join(' | '),
      buttons: [...li.querySelectorAll('.acts button')].map(text),
    })),
    done: [...box.querySelectorAll('.done')].map(text),
    said: text(box.querySelector('.said')),
    doc: text(box.querySelector('.doc')),
  };
}

/** The panel for a page's tab: { see(), once(ok, what), press(label, nth), focus(), close }. */
async function panel(page) {
  const tab = await h.tabId(page);
  const p = await h.extPage(`panel/panel.html?tab=${tab}`);
  const see = () => p.call(shown);
  return {
    call: p.call,
    close: p.close,
    see,
    focus: () => p.call(() => document.activeElement.textContent),
    press: (label, nth = 0) =>
      p.call(
        ([words, n]) => {
          const all = [...document.querySelectorAll('#look button')].filter((b) => b.textContent.startsWith(words));
          all[n].focus();
          all[n].click();
        },
        [label, nth],
      ),
    async once(ok, what, timeout = 15000) {
      const from = Date.now();
      for (;;) {
        const now = await see();
        if (ok(now)) return { ...now, took: Date.now() - from };
        if (Date.now() - from > timeout) throw new Error(`Never ${what}: ${JSON.stringify(now, null, 1)}`);
        await wait(50);
      }
    },
  };
}

const held = (page, id) => page.evaluate((key) => window.held[key], id);
const sent = async (page) => assert.equal(await page.evaluate(() => window.sent), 0, 'nothing sent');
/** Press Fill this page as the popup does, and wait for its check to end. */
async function fill(page) {
  await h.handler('jtf:fill', page, { check: true, ai: true, toast: true });
  return ended(page, 'fill');
}
async function ended(page, kind) {
  return until(
    h.bg,
    async ([tab, k]) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' && r.kind === k ? r : null;
    },
    [await h.tabId(page), kind],
    60000,
  );
}

/** Keep what a page's toasts say, on its <html>. */
async function listen(page) {
  await h.bg(
    async (id) => {
      await globalThis.JTFBackground.ensureInjected(id);
      await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: () => {
          const show = globalThis.__jtf.toast;
          globalThis.__jtf.toast = (message, opts) => {
            document.documentElement.dataset.toasts = `${document.documentElement.dataset.toasts || ''}\n${message}`;
            return show(message, opts);
          };
        },
      });
    },
    await h.tabId(page),
  );
}
const toasts = (page) => page.$eval('html', (el) => el.dataset.toasts || '');

const about = (words) => (s) => s.finds.some((f) => `${f.saw} ${f.should}`.includes(words));
const SCHOOL = 'School says “Concordia University”.';

test('a school the site read wrongly: both sides said, changed from the panel, as the form itself registers it', async () => {
  const page = await h.open('last-look.html?one&parsed');
  await fill(page);
  assert.equal(await held(page, 'school'), 'Concordia University', 'what the page holds is left as it is');
  const p = await panel(page);
  const s = await p.once(about('Concordia'), 'said the school is wrong');
  assert.equal(s.head, 'Last look');
  assert.equal(s.subs[0], 'Put right first');
  const [f] = s.finds;
  assert.deepEqual(f, {
    saw: SCHOOL,
    should: `Your profile says ${UCL}.`,
    at: 'Education · put there by the page',
    buttons: [`Change it to ${UCL}`, 'Show me', 'It’s right'],
  });
  assert.ok(about('“I confirm that what I have written is true and…” is required and empty.')(s), 'the tick');
  assert.match(s.said, /^Checked \d answers on this page\.$/, JSON.stringify(s));

  await p.press('Change it to');
  const now = await p.once((x) => x.done.length && !about('Concordia')(x), 'changed it');
  assert.equal(now.done[0], 'Changed: School. Show me');
  assert.equal(await held(page, 'school'), UCL, 'the form’s own value');
  assert.equal(await value(page, '#school'), UCL);
  // Yours now, as if you had chosen it: the next look has nothing to say of it.
  await p.call(() => new Promise((resolve) => setTimeout(resolve, 1500)));
  assert.ok(!about('School')(await p.see()));
  await sent(page);
  await p.close();
  await page.close();
});

test('its list hasn’t got yours: both sides, and no button that would only guess', async () => {
  const page = await h.open('last-look.html?one&parsed&short');
  await fill(page);
  const p = await panel(page);
  const s = await p.once(about('Concordia'), 'said the school is wrong');
  assert.equal(s.finds[0].should, 'Your profile says University College London.');
  assert.deepEqual(s.finds[0].buttons, ['Show me', 'It’s right']);
  await p.press('Show me');
  await until(page.evaluate.bind(page), () => document.activeElement.id === 'school');
  await sent(page);
  await p.close();
  await page.close();
});

test('an old email the site read off a CV and the fill left alone is said, and yours put in its place', async () => {
  const page = await h.open('last-look.html?one');
  await page.evaluate(() => window.parse('email', 'a.lovelace@old-school.example'));
  await fill(page);
  const p = await panel(page);
  const s = await p.once(about('old-school'), 'said the email is wrong');
  const f = s.finds.find((x) => /old-school/.test(x.saw));
  assert.equal(f.saw, 'Email says “a.lovelace@old-school.example”.');
  assert.equal(f.should, 'Your profile says ada@example.com.');
  assert.equal(f.at, 'About you · put there by the page');
  assert.equal(f.buttons[0], 'Change it to ada@example.com');
  await p.press('Change it to ada@');
  await p.once((x) => x.done.length && !about('old-school')(x), 'changed it');
  assert.equal(await held(page, 'email'), 'ada@example.com', 'the form’s own value');
  // Typed by you, it is yours to say: another of your addresses, on purpose.
  await page.click('#email');
  await page.$eval('#email', (el) => el.select());
  await page.keyboard.type('ada.lovelace@work.example');
  await wait(1500);
  const typed = await p.see();
  assert.ok(!about('Email')(typed), JSON.stringify(typed.finds));
  await sent(page);
  await p.close();
  await page.close();
});

test('another employer typed into the essay is said within two seconds; “It’s right” holds, and Undo takes it back', async () => {
  const page = await h.open('last-look.html?one');
  await fill(page);
  const p = await panel(page);
  await p.once((s) => s.head === 'Last look' && /Checked/.test(s.said), 'looked');
  assert.ok(!about('Optiver')(await p.see()));
  await typeInto(
    page,
    '#why',
    'I price options for fun, and I would be excited to join Optiver’s trading floor this summer.',
  );
  const s = await p.once(about('Optiver'), 'said Optiver');
  assert.ok(s.took < 2000, `within two seconds: ${s.took} ms`);
  const f = s.finds.find((x) => /Optiver/.test(x.saw));
  assert.match(f.saw, /^“….*excited to join Optiver’s trading floor this summer\.”$/);
  assert.equal(f.should, 'This application is to Northmoor Capital.');
  assert.equal(f.at, `${WHY} · typed by you`);

  const nth = s.finds.indexOf(f);
  await p.press('It’s right', nth);
  const done = await p.once((x) => x.done.length && !about('Optiver')(x), 'took it away');
  assert.equal(done.done[0], `Left as it is: ${WHY}. Undo`);
  assert.equal(await p.focus(), 'Undo', 'the keyboard is where the button was');
  await p.press('Undo');
  await p.once(about('Optiver'), 'brought it back');
  await p.press('It’s right', nth);
  await p.once((x) => x.done.length, 'took it away again');
  // Read again, and by a panel opened afresh: it was said for this application, not for this panel.
  await typeInto(page, '#last_name', 'Byron');
  await wait(1500);
  assert.ok(!about('Optiver')(await p.see()));
  await p.close();
  const again = await panel(page);
  await again.once((x) => /Checked/.test(x.said), 'looked');
  assert.ok(!about('Optiver')(await again.see()));
  // Another answer is another matter.
  await typeInto(page, '#why', 'I would love to work at Optiver, for its people and for what it teaches them.');
  await again.once(about('Optiver'), 'looked at the new answer');
  await sent(page);
  await again.close();
  await page.close();
});

test('142 words under “100 words”, and reading it all through', async () => {
  const page = await h.open('last-look.html?one');
  await fill(page);
  const p = await panel(page);
  await typeInto(page, '#why', 'word '.repeat(142).trim());
  const s = await p.once(about('142 words'), 'counted them');
  assert.ok(about('142 words, and the question asks for 100.')(s));
  await typeInto(page, '#why', 'word '.repeat(98).trim());
  await p.once((x) => !about('words, and the question')(x), 'let it go');
  await p.press('Read it through');
  const { doc } = await p.once((x) => x.doc, 'opened it');
  for (const words of ['About you', 'First name', 'Ada', 'Education', UCL, 'CV', 'ada_cv.pdf', 'Not ticked'])
    assert.ok(doc.includes(words), `${words}: ${doc.slice(0, 400)}`);
  await sent(page);
  await p.close();
  await page.close();
});

test('a step before the last says only what is wrong on its face, and the last step remembers it', async () => {
  const page = await h.open('last-look.html?parsed');
  await fill(page);
  const p = await panel(page);
  const s = await p.once(about('Concordia'), 'said the school is wrong');
  assert.equal(s.head, 'Put right first');
  assert.equal(s.said, '', 'no verdict before the last step');
  await page.click('#go');
  await until(page.evaluate.bind(page), () => window.pressed === 1);
  const last = await p.once((x) => x.head === 'Last look' && about('Concordia')(x), 'kept it for the last step');
  const f = last.finds.find((x) => x.saw === SCHOOL);
  assert.equal(f.should, 'Your profile says University College London.');
  assert.equal(f.at, 'Education · put there by the page | On step 1: go back to it on the page.');
  assert.deepEqual(f.buttons, ['It’s right'], 'JobToFill doesn’t press the page’s own Back');
  assert.match(last.said, /Checked \d+ answers on step/);
  await sent(page);
  await p.close();
  await page.close();
});

test('the toast after Fill this page says it, where it said everything is in', async () => {
  const page = await h.open('last-look.html?one&parsed');
  await page.click('#declare');
  await listen(page);
  const run = await fill(page);
  const line =
    'Last look: School says “Concordia University”, your profile says University College London (UCL). Open JobToFill beside the page to put it right.';
  assert.equal(run.message, line);
  assert.equal(run.state, 'stopped', 'yours to settle, not done');
  assert.ok((await toasts(page)).includes(`Checked the page. ${line}`), await toasts(page));
  await sent(page);
  await page.close();

  const right = await h.open('last-look.html?one');
  await right.click('#declare');
  const fine = await fill(right);
  assert.equal(fine.state, 'done');
  assert.match(fine.message, /Everything the page asks for is in\.$/);
  await sent(right);
  await right.close();
});

test('Apply for me’s end card says it too, from a step behind it, and stops at Submit', async () => {
  const page = await h.open('last-look.html?parsed');
  await listen(page);
  await h.handler('jtf:autopilot', page);
  const run = await ended(page, 'auto');
  assert.equal(await page.evaluate(() => window.pressed), 1, JSON.stringify(run));
  assert.equal(run.state, 'stopped');
  assert.match(run.message, /^Everything the page asks for is in.*but something looks wrong/);
  assert.doesNotMatch(run.message, /ready to submit/i);
  assert.match(
    run.message,
    /Last look: School says “Concordia University”, your profile says University College London\. Open JobToFill beside the page to put it right\./,
  );
  assert.match(await toasts(page), /Last look: School says “Concordia University”/);
  await sent(page);
  await page.close();
});
