// Exercise the actual extension worker with local application pages. No network model or account required.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, PROFILE, value, until } from './harness.mjs';

let h;
let profileId;
before(async () => {
  h = await launch();
  profileId = await h.setProfile(PROFILE);
});
after(async () => h.close());

async function form(t, query = '') {
  const page = await h.open('ai-questions-grow.html' + query);
  t.after(() => page.close());
  return page;
}

for (const [reason, patch] of [
  ['a different profile', { profileId: 'another' }],
  ['a different requisition', { job: 'REQ99999' }],
  ['a different host', { host: 'jobs.example.org' }],
  ['an explicit approval for a page that has changed again', { job: 'REQ99999', confirmed: true }],
]) {
  test('Studio keeps the unattached draft when presented with ' + reason, async (t) => {
    const page = await form(t, '?job=REQ12345');
    const url = new URL(page.url());
    if (patch.job) url.searchParams.set('job', patch.job);
    if (patch.host) url.hostname = patch.host;
    const original = await h.bg((entry) => globalThis.JTF.store.saveLetter(entry), {
      profileId: patch.profileId || profileId,
      text: 'A draft.',
      url: url.href,
    });
    const out = await h.handler('jtf:attach', page, {
      letterId: original.id,
      confirmedUrl: patch.confirmed ? url.href : null,
    });
    const saved = await h.bg(
      async (id) => (await globalThis.JTF.store.getLetters()).find((l) => l.id === id),
      original.id,
    );
    assert.equal(saved.attachedAt, undefined, reason);
    assert.equal(saved.url, original.url);
    assert.match(out.error, /profile|job|application/i);
  });
}

test('a hash-routed posting survives a transition to an anonymous application step', async (t) => {
  const page = await form(t, '#/jobs/frontend-developer');
  const tabId = await h.tabId(page);
  const previous = page.url();
  const trail = () =>
    h.bg(async (key) => (await globalThis.JTF.api.storage.session.get(key))[key] || [], 'trail:' + tabId);
  await until(async () => (await trail()).length, undefined, undefined, 3000);
  await page.evaluate(() => history.pushState({}, '', '#/apply'));
  const ctx = await h.handler('jtf:job-context', null, { tabId });
  assert.ok(
    ctx.trail.some((e) => e.url === previous),
    JSON.stringify(ctx.trail),
  );
});

test('an earlier profile’s tab cache cannot supply the job for a new profile', async (t) => {
  const page = await form(t, '?jobId=R-6543');
  const tabId = await h.tabId(page);
  const result = await h.bg(
    async ([tabId, url, profileId]) => {
      const { store } = globalThis.JTF;
      await store.setTabJob(tabId, {
        host: new URL(url).hostname,
        url,
        profileId: 'another',
        job: { company: 'Other', description: 'Another job.' },
      });
      await store.saveLetter({ profileId, url, tabId, attachedAt: Date.now(), analysis: { company: 'Current' } });
      return globalThis.JTFBackground.jobFor(tabId);
    },
    [tabId, page.url(), profileId],
  );
  assert.equal(result.company, 'Current');
});

for (const change of ['profile edited', 'AI disabled', 'permission revoked']) {
  test('a delayed answer cannot run after ' + change, async (t) => {
    const page = await form(t, '?jobId=R-2111');
    const tabId = await h.tabId(page);
    const out = await h.bg(
      async ([tabId, change]) => {
        const { store, answers } = globalThis.JTF;
        const bg = globalThis.JTFBackground;
        const { profile, settings } = await store.getActive();
        const [frame] = await bg.callFrames(tabId, 'pending', [{ profile, settings, ai: false }], [0]);
        const question = frame.items.find((item) => item.question.includes('project you are proud of'));
        const original = answers.answerBatch;
        try {
          await store.saveSettings({ aiAnswers: true, aiSensitive: { legal: true } });
          answers.answerBatch = async (_chat, _context, [item]) => {
            if (change === 'profile edited') await store.saveProfile({ ...profile, extraDetails: 'Different facts.' });
            if (change === 'AI disabled') await store.saveSettings({ aiAnswers: false });
            if (change === 'permission revoked') await store.saveSettings({ aiSensitive: { legal: false } });
            return {
              answers: [{ id: item.id, value: 'An out of date answer.', kind: 'text', warnings: [] }],
              skipped: [],
            };
          };
          return await bg.answerWithAi(tabId, [{ ...question, frameId: 0 }], { noJob: true });
        } finally {
          answers.answerBatch = original;
          await store.saveSettings({ aiAnswers: settings.aiAnswers, aiSensitive: settings.aiSensitive });
          await store.saveProfile(profile);
          for (const entry of await store.getAnswers()) await store.removeAnswers(entry.id);
        }
      },
      [tabId, change],
    );
    assert.equal(await value(page, '#qb'), '');
    assert.match(out.error, /profile|settings|permission/i);
  });
}

test('a saved answer is rechecked if permissions change while the store is reading it', async (t) => {
  const page = await form(t, '?jobId=R-78643');
  const out = await h.bg(
    async (tabId) => {
      const { store, answers } = globalThis.JTF;
      const bg = globalThis.JTFBackground;
      const { profile, settings } = await store.getActive();
      const [frame] = await bg.callFrames(tabId, 'pending', [{ profile, settings, ai: false }], [0]);
      const question = frame.items.find((item) => item.question.includes('project you are proud of'));
      const original = store.answersFor;
      try {
        await store.saveSettings({ aiAnswers: true });
        store.answersFor = async () => {
          await store.saveSettings({ aiAnswers: false });
          return [{ key: answers.questionKey(question), value: 'An old answer.', kind: 'text' }];
        };
        return await bg.answerWithAi(tabId, [{ ...question, frameId: 0 }], { noJob: true });
      } finally {
        store.answersFor = original;
        await store.saveSettings({ aiAnswers: settings.aiAnswers });
      }
    },
    await h.tabId(page),
  );
  assert.equal(await value(page, '#qb'), '');
  assert.match(out.error, /permission/i);
});

test('a closing Settings page keeps its keystroke and changes made elsewhere, without reviving removed profiles', async () => {
  const result = await h.bg(async () => {
    const { store } = globalThis.JTF;
    const keep = globalThis.JTFBackground.handlers['jtf:keep'];
    const { profile } = await store.getActive();
    const edited = structuredClone(profile);
    edited.personal.firstName = 'Augusta';
    const edit = { base: profile, profile: edited };
    const copy = await store.createProfile('Second');
    const secondEdit = { base: copy, profile: { ...copy, name: 'A stale copy' } };
    try {
      const latest = structuredClone(profile);
      latest.personal.lastName = 'Byron';
      latest.customAnswers.push({ id: 'learned', question: 'Office', answer: 'London' });
      await store.saveProfile(latest);
      await store.deleteProfile(copy.id);
      await keep({ edit }, {});
      await keep({ edit: secondEdit }, {});
      const { profiles } = await store.loadAll();
      const saved = profiles[profile.id];
      return {
        first: saved.personal.firstName,
        last: saved.personal.lastName,
        retained: saved.customAnswers.some((a) => a.id === 'learned'),
        revived: !!profiles[copy.id],
      };
    } finally {
      await store.saveProfile(profile);
      if ((await store.loadAll()).profiles[copy.id]) await store.deleteProfile(copy.id);
    }
  });
  assert.deepEqual(result, { first: 'Augusta', last: 'Byron', retained: true, revived: false });
});

test('only unused, required employment rows get the requested N/A, even with a partially imported employer', async (t) => {
  const page = await form(t, '?jobId=R-383883');
  const jobs = structuredClone(PROFILE.experience);
  jobs[1].employerPhone = '+44 20 7946 0101';
  jobs[1].reasonForLeaving = 'Placement completed';
  await h.setProfile({ experience: jobs });
  t.after(() => h.setProfile(PROFILE));
  await page.$eval('form', (form) => {
    const rows = Array.from(
      { length: 4 },
      (_, i) => `
    <div><label for="company${i}">${i + 1}. Employer Name</label><input id="company${i}" required value="${i === 2 ? 'Imported Ltd' : ''}"></div>
    <fieldset><legend>Is this your current employer?</legend>
      <label><input type="radio" name="current${i}" value="yes" required>Yes</label>
      <label><input type="radio" name="current${i}" value="no">No</label>
    </fieldset>
    <div><label for="phone${i}">Employer Phone Number</label><input id="phone${i}" required></div>
    <div><label for="why${i}">Reason for Leaving</label><textarea id="why${i}" required></textarea></div>
    <div><label for="duties${i}">Job duties</label><textarea id="duties${i}"></textarea></div>`,
    ).join('');
    form.innerHTML = `<label>First name<input id="first" name="first_name"></label>
    <section><h2>Employment</h2>
    <div><label for="notice">Please provide your employment history below. If you have not had 4 employers, please fill what you can and write "N/A" for the remainder of your answers.</label>
    <input type="checkbox" id="notice"></div>${rows}</section>`;
  });
  const currentStatuses = async () => {
    const { map } = await h.handler('jtf:pagemap', page);
    return map.fields.filter((f) => f.rules.type === 'exp.current').map((f) => f.rules.status);
  };
  assert.deepEqual(await currentStatuses(), ['ok', 'ok', 'empty', 'ok']);
  await h.fill(page);
  const values = await page.evaluate(() =>
    Array.from({ length: 4 }, (_, i) =>
      ['company', 'phone', 'why', 'duties'].map((k) => document.getElementById(k + i).value),
    ),
  );
  assert.equal(values[0][1], '', JSON.stringify(values));
  assert.deepEqual(
    values[1].slice(0, 3),
    ['Babbage Labs', jobs[1].employerPhone, jobs[1].reasonForLeaving],
    JSON.stringify(values),
  );
  assert.deepEqual(values[2], ['Imported Ltd', '', '', ''], JSON.stringify(values));
  assert.deepEqual(values[3], ['N/A', 'N/A', 'N/A', ''], JSON.stringify(values));
  const currents = () =>
    page.evaluate(() =>
      Array.from(
        { length: 4 },
        (_, i) => document.querySelector('input[name="current' + i + '"]:checked')?.value || '',
      ),
    );
  assert.deepEqual(await currents(), ['yes', 'no', '', 'no']);
  assert.deepEqual(await currentStatuses(), ['ok', 'ok', 'empty', 'ok']);
  await h.fill(page);
  assert.deepEqual(await currents(), ['yes', 'no', '', 'no']);
});
