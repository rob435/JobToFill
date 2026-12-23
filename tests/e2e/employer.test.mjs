// End-to-end: what JobToFill knows of the employer a form is to (lib/employer.js), on the page itself. "Have you
// previously applied to Acme Capital?" is Yes with the role and date where the log has an application sent there, over a
// profile's No; the application being made is none; "Learn from this page" keeps it out of the profile; the last look
// says a No put there by hand; and a job opened from Trackr was heard of there. Nothing is ever sent.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch, PROFILE, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let profileId;
const DAY = 24 * 3600e3;
const FORM = 'applied-before.html';
const at = Date.now() - 40 * DAY;
const month = new Date(at).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const day = (d) => {
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year });
};
const analyst = {
  id: 'ops',
  url: 'https://job-boards.greenhouse.io/acmecapital/jobs/4412345',
  host: 'job-boards.greenhouse.io',
  company: 'Acme Capital',
  role: 'Operations Analyst',
  date: at,
  filled: 20,
  stage: 'applied',
  reached: 'applied',
  stageAt: at,
  manual: { stage: 'applied', at },
};
const log = (...entries) =>
  h.bg(
    ([list, id]) => globalThis.JTF.store.updateHistory(() => list.map((e) => ({ profileId: id, ...e }))).then(() => 0),
    [entries, profileId],
  );
/**
 * Fill `page`, until the log has it too: it is written after the fill, and not into the next test's. (Nothing to fill,
 * nothing logged: a box emptied by a test may have been put back before the fill, content/keep.js.)
 */
const fill = async (page) => {
  const from = Date.now();
  const r = await h.fill(page);
  const has = (t) => globalThis.JTF.store.getHistory().then((l) => l.some((a) => a.updatedAt >= t));
  if (r.filled) await until(h.bg, has, from);
  return r;
};
/** What the form holds, as the page has it. */
const holds = (page) =>
  page.evaluate(() => {
    const said = (name) => document.querySelector(`[name="${name}"]:checked`)?.parentElement.textContent.trim() || '';
    return {
      applied: said('q1'),
      which: document.querySelector('#which').value,
      worked: said('q3'),
      heard: document.querySelector('#heard').value,
      sent: window.sent,
    };
  });

before(async () => {
  h = await launch();
  profileId = await h.setProfile({
    ...PROFILE,
    job: { ...PROFILE.job, referralSource: '' },
    compliance: { previouslyApplied: 'No', previouslyEmployed: 'No' },
  });
});
after(async () => {
  if (h) await h.close();
});

test('applied there before: Yes from the log, with the role and when; without one, what the profile says', async () => {
  await log({ ...analyst, stage: 'filled', reached: 'filled', manual: undefined });
  const first = await h.open(FORM);
  const r = await fill(first);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(await holds(first), { applied: 'No', which: '', worked: 'No', heard: 'LinkedIn', sent: 0 });
  await first.close();

  await log(analyst);
  const page = await h.open(`${FORM}?utm_source=Trackr&utm_campaign=UK_Finance_2027`);
  await fill(page);
  const now = await holds(page);
  assert.deepEqual(now, {
    applied: 'Yes',
    which: `Operations Analyst, ${month}`,
    worked: 'No',
    heard: 'Online job board',
    sent: 0,
  });

  // A second fill, once this very application is in the log as sent, still says the one before it.
  await h.bg(async (url) => {
    const { store, api } = globalThis.JTF;
    const [mine] = (await store.getHistory()).filter((a) => a.url.startsWith(url.split('?')[0]));
    const now = Date.now();
    const { history } = await api.storage.local.get('history');
    const sent = { stage: 'applied', reached: 'applied', stageAt: now, manual: { stage: 'applied', at: now } };
    await api.storage.local.set({ history: history.map((a) => (mine && a.id === mine.id ? { ...a, ...sent } : a)) });
  }, page.url());
  await page.evaluate(() => (document.querySelector('#which').value = ''));
  await fill(page);
  assert.equal(await value(page, '#which'), `Operations Analyst, ${month}`);
  await page.close();
});

test('one whose Submit was pressed and nobody saw go: left for you, with why', async () => {
  const pressed = { at, host: analyst.host };
  await log({ ...analyst, stage: 'filled', reached: 'filled', manual: undefined, pressed });
  const page = await h.open(`${FORM}?pressed`);
  await fill(page);
  const now = await holds(page);
  assert.deepEqual([now.applied, now.which], ['', '']);
  const sheet = await h.handler('jtf:sheet', page, { asked: true });
  const row = sheet.rows.find((r) => /previously applied/.test(r.question));
  assert.match(row.whyWords, /^you pressed Submit there before, but JobToFill didn’t see it go through/);
  await page.close();
});

test('worked there before: the employer the page names, against the profile’s work', async () => {
  await log();
  const before = (await h.profile()).experience;
  await h.setProfile({
    experience: [{ ...PROFILE.experience[0], company: 'Acme Capital Ltd' }, PROFILE.experience[1]],
  });
  const page = await h.open(`${FORM}?worked`);
  await fill(page);
  const now = await holds(page);
  assert.equal(now.worked, 'Yes');
  assert.equal(now.applied, 'No', 'an empty log says nothing: the profile’s own answer stands');
  await page.close();
  await h.setProfile({ experience: before });
});

test('the AI is told that there was an application here before, never which or when', async () => {
  const ai = await mockAi();
  try {
    await h.bg(async (baseUrl) => {
      const { store } = globalThis.JTF;
      await store.saveSettings({ ai: { provider: 'custom', baseUrl, model: 'mock' } });
      await store.setAiKey('test-key');
    }, ai.url);
    const asked = async (query) => {
      const from = ai.calls.length;
      const page = await h.open(`${FORM}?${query}`);
      // A box about the one before it, which the log fills with the role and the month.
      await page.$eval('#which', (el) =>
        el.insertAdjacentHTML('afterend', '<label for="more">Please give further details</label><textarea id="more">'),
      );
      const r = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { waitAi: true }), await h.tabId(page));
      assert.equal(r.ai.status, 'done', JSON.stringify(r.ai));
      await page.close();
      const sent = ai.calls.slice(from).filter((c) => c.kind.startsWith('answers'));
      assert.ok(sent.length, JSON.stringify(ai.calls.map((c) => c.kind)));
      return sent.map((c) => JSON.stringify(c)).join('\n');
    };
    await log(analyst);
    const told = await asked('ai=1');
    assert.match(told, /Has applied to this employer before: Yes/);
    assert.match(told, /Please give further details/);
    assert.doesNotMatch(told, /Operations Analyst/);
    await log();
    assert.match(await asked('ai=2'), /Has applied to this employer before: No/);
  } finally {
    await h.bg(() => globalThis.JTF.store.setAiKey(''));
    await ai.close();
  }
});

test('Learn from this page: one form’s Yes is no answer for every employer', async () => {
  await log();
  const page = await h.open(`${FORM}?learn`);
  await fill(page);
  await page.click('#applied input[value="1"]');
  await page.click('#worked input[value="1"]');
  await typeInto(page, '#which', 'Trader, 2024');
  await typeInto(page, '#first', 'Augusta');
  const learnt = await h.handler('jtf:learn', page);
  assert.deepEqual(
    learnt.items.map((x) => x.path || x.question),
    ['personal.firstName'],
    JSON.stringify(learnt.items),
  );
  await page.close();
});

test('the last look: a No the log contradicts, changed from there, and a letter for the other role', async () => {
  await log(analyst);
  const page = await h.open(`${FORM}?look`);
  await fill(page);
  await page.click('#applied input[value="0"]');
  await typeInto(page, '#note', 'I am applying for the Operations Analyst role because I like how your desks work.');
  const look = await h.handler('jtf:look', page);
  const found = look.findings.filter((f) => /^(before|role)$/.test(f.kind));
  assert.deepEqual(
    found.map((f) => [f.level, f.saw, f.should]),
    [
      [
        'first',
        'Previously applied says “No”.',
        `You applied to Acme Capital on ${day(new Date(at))} (Operations Analyst).`,
      ],
      [
        'first',
        '“I am applying for the Operations Analyst role because I like how your desks work.”',
        'This application is for Data Engineer.',
      ],
    ],
    JSON.stringify(look, null, 1),
  );
  assert.deepEqual(found[0].fix, { label: 'Change it to Yes', was: 'No' });
  assert.equal(found[0].by, 'typed by you');
  const { row } = found[0];
  await h.handler('jtf:sheet-set', page, { frameId: row.frameId, id: row.id, rules: true, was: 'No' });
  assert.equal((await holds(page)).applied, 'Yes');
  const after = await h.handler('jtf:look', page);
  assert.ok(!after.findings.some((f) => f.kind === 'before'), JSON.stringify(after.findings));
  assert.equal((await holds(page)).sent, 0);
  await page.close();
});

test(
  'settings: a new profile’s LinkedIn is shown as the blank it is, and one you write is yours',
  { skip: isFirefox && 'uses Playwright page APIs' },
  async () => {
    await h.setProfile({ job: { referralSource: 'LinkedIn', referralDefault: true } });
    const heard = async (query) => {
      const page = await h.open(`${FORM}?utm_source=Trackr&${query}`);
      await fill(page);
      const { heard: said } = await holds(page);
      await page.close();
      return said;
    };
    assert.equal(await heard('new'), 'Online job board');
    const page = await h.context.newPage();
    await page.goto(h.extUrl('options/options.html#work'));
    const box = 'input[name="job.referralSource"]';
    await page.waitForSelector(box);
    assert.equal(await page.inputValue(box), '');
    await page.fill(box, 'LinkedIn');
    await page.waitForSelector('#save-state.saved');
    await page.waitForTimeout(500);
    const { job } = await h.profile();
    assert.deepEqual([job.referralSource, job.referralDefault], ['LinkedIn', false]);
    await page.reload();
    await page.waitForSelector(box);
    assert.equal(await page.inputValue(box), 'LinkedIn');
    await page.close();
    assert.equal(await heard('chosen'), 'LinkedIn');
  },
);
