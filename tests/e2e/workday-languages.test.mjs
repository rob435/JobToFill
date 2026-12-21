// Workday's "Languages" where a tenant asks for more of them (workday-languages.html): entries it read from the CV in its
// own order, and a required level for Comprehension, Overall, Reading Proficiency… on a scale of its own. Each level is
// the one of the language its entry shows, from the profile or the CV's own words; a language with nothing said of it is
// left for the person by name, and never the AI's to guess. "I also missed out some language reading, writing,
// comprehension Workday checks."
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch, PROFILE, until } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let ai;
let profileId;
const SPEAKS = {
  ...PROFILE,
  languages: 'English (native), French (reading C1, speaking and writing B2), German, Mandarin (HSK 4)',
};

before(async () => {
  h = await launch();
  ai = await mockAi();
  profileId = await h.setProfile(SPEAKS);
  await h.bg(async (baseUrl) => {
    const { store } = globalThis.JTF;
    await store.saveSettings({ ai: { provider: 'custom', baseUrl, model: 'mock' } });
    await store.setAiKey('test-key');
  }, ai.url);
});
after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

/** What every widget of the page registered, by language entry; the menus are closed again and opened at most once. */
async function registered(page) {
  const out = await page.evaluate(() => {
    const value = (el) => el.dataset.value || null;
    const entries = [...document.querySelectorAll('[data-automation-id^="language-"]')].map((e) => ({
      language: e.querySelector('button').textContent,
      levels: [...e.querySelectorAll('button')].slice(1).map(value),
      ticked: value(e.querySelector('input[type="checkbox"]')) || 'false',
    }));
    const other = Object.fromEntries(
      ['fr-Reading', 'fr-Listening', 'fr-Overall', 'german', 'english'].map((id) => [
        id,
        value(document.getElementById(id)),
      ]),
    );
    return { entries, other, open: document.querySelectorAll('.wd-menu, [aria-expanded="true"]').length };
  });
  assert.equal(out.open, 0, 'every menu is closed again');
  return out;
}

test('Workday languages: each entry’s levels are those of the language it shows, and the rest are left by name', async () => {
  const page = await h.open('workday-languages.html');
  const r = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { waitAi: true }), await h.tabId(page));
  assert.equal(r.error, undefined);
  const { entries, other } = await registered(page);
  const [LOW, PRO, FULL, NATIVE] = [
    '1 - Elementary',
    '3 - Professional Working',
    '4 - Full Professional',
    '5 - Native or Bilingual',
  ];
  assert.deepEqual(entries, [
    // Comprehension (what you take in: your reading), Overall (the lowest you give), Reading, Speaking, Writing.
    { language: 'French', levels: [FULL, PRO, FULL, PRO, PRO], ticked: 'false' },
    { language: 'English', levels: Array(5).fill(NATIVE), ticked: 'true' },
    { language: 'German', levels: Array(5).fill(null), ticked: 'false' },
    // “HSK 4” is on no scale of these: the AI reads it (the stand-in takes a list's first option).
    { language: 'Chinese (Mandarin)', levels: Array(5).fill(LOW), ticked: 'false' },
  ]);
  assert.deepEqual(other, {
    'fr-Reading': 'C1 Advanced',
    'fr-Listening': 'C1 Advanced',
    'fr-Overall': 'B2 Upper Intermediate',
    german: null,
    english: '5',
  });
  assert.ok(r.missing.includes('How well you know German'), JSON.stringify(r.missing));
  // Each question put to the AI says which language it is about, and none is about German: there is nothing to go on.
  const asked = ai.calls
    .filter((c) => c.kind === 'answers')
    .map((c) => String(c.json.messages.at(-1).content))
    .flatMap((text) => JSON.parse(text.slice(text.indexOf('QUESTIONS:') + 10)));
  assert.deepEqual(
    [...new Set(asked.map((q) => q.section))],
    ['Languages 4: Chinese (Mandarin)'],
    JSON.stringify(asked, null, 1),
  );
  await page.close();
});

test('Workday languages: the CV’s own words count where the profile only names the language', async () => {
  // Its CV has a sidebar: "Languages / English (native) / French (fluent) / Italian (good)".
  const cv = await readFile(new URL('../fixtures/docs/ada-sidebar.pdf', import.meta.url));
  await h.setProfile({ ...PROFILE, languages: 'English (C2), French, Italian' });
  await h.bg(
    async ([id, dataUrl]) =>
      globalThis.JTF.store.setDoc(id, 'resume', { name: 'CV.pdf', type: 'application/pdf', size: 9000, dataUrl }),
    [profileId, `data:application/pdf;base64,${cv.toString('base64')}`],
  );
  const page = await h.open('workday-languages.html?held=French||English');
  const tab = await h.tabId(page);
  const r = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { check: true }), tab);
  assert.equal(r.error, undefined);
  const { entries, other } = await registered(page);
  assert.deepEqual(entries, [
    { language: 'French', levels: Array(5).fill('4 - Full Professional'), ticked: 'true' },
    // The empty entry takes the language of yours no other one has.
    { language: 'Italian', levels: Array(5).fill('2 - Limited Working'), ticked: 'false' },
    // What your profile says is what counts: C2, whatever the CV says, is no native.
    { language: 'English', levels: Array(5).fill('4 - Full Professional'), ticked: 'false' },
  ]);
  assert.equal(other['fr-Overall'], 'C1 Advanced');
  assert.equal(other.german, null, 'no language of yours');
  assert.deepEqual(r.missing, ['How well you know German']);
  // What the check after the fill says is left names the language too, not just “Reading”.
  const ended = await until(
    h.bg,
    async (id) => {
      const run = await globalThis.JTFBackground.runStatus(id);
      return run && run.state !== 'running' ? run : null;
    },
    tab,
    30000,
  );
  assert.match(ended.message, /Left for you: “How well you know German”\. \(your profile has nothing for it/);
  await page.close();
});
