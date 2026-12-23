// End-to-end: what a fill does on the page and what the popup then says of it, on forms the live trial got wrong: the
// entries a section's own "Add" makes room for and the ones left unfinished, an upload the page couldn't take, a list whose
// chosen option is blank underneath, a date the form can't take, follow-ups worded alike, and the outline on a grown list.
// With the stand-in AI (mock-ai.mjs). Nothing is ever submitted.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, launch, text, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await mockAi();
  const profile = structuredClone(PROFILE);
  Object.assign(profile.address, {
    postalCode: 'WC1E 6BT',
    country: 'United Kingdom',
    city: 'London',
    line1: '12 Gower St',
  });
  const id = await h.setProfile(profile);
  await h.bg(
    async ([pid, dataUrl, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(pid, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
    },
    [id, RESUME_PDF, ai.url],
  );
});

after(async () => {
  await h.close();
  await ai.close();
});

const state = async (page) => JSON.parse(await text(page, '#state'));

/** Press Fill this page as the popup does and wait for its check: { summary, run }. */
async function fill(page) {
  const summary = await h.handler('jtf:fill', page, { check: true });
  const run = await until(
    h.bg,
    async (tab) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' ? r : null;
    },
    await h.tabId(page),
    90000,
  );
  return { summary, run };
}

/** What is left for you, as the popup lists it: { question: why }. */
const left = (run) => Object.fromEntries((run.left || []).map((x) => [x.question, x.why]));

/** The questions the AI was asked since `from` calls, by their words. */
const askedSince = (from) =>
  ai.calls
    .slice(from)
    .filter((c) => c.kind === 'answers')
    .flatMap((c) =>
      JSON.parse(String(c.json.messages.find((m) => m.role === 'user').content).split('QUESTIONS:\n')[1]),
    );

/** The profile for one test, then the usual one again. */
async function withProfile(patch, run) {
  const was = await h.profile();
  await h.setProfile(patch);
  try {
    await run();
  } finally {
    await h.setProfile(was);
  }
}

test('Paylocity: “Add Work History” and “Add Education”, under titles that are no headings and a dialog that asks for the CV first', async () => {
  // Advantage Capital, CCK Strategies: both sections stood empty, neither button pressed, and nothing said of it.
  const page = await h.open('paylocity.html?history');
  const { run } = await fill(page);
  const s = await state(page);
  assert.deepEqual(s.adds, ['education', 'workhistory', 'workhistory'], 'once for each entry of yours');
  assert.equal(s.deletes, 0, '“Delete This Work History” is never pressed');
  const at = (id) => value(page, `[id="${id}"]`);
  assert.deepEqual(
    [await at('educationHistory.name.0'), await at('educationHistory.areaOfStudy.0')],
    ['University of Cambridge', 'Mathematics'],
  );
  for (const [i, job] of PROFILE.experience.entries())
    assert.deepEqual(
      [await at(`workHistory.companyName.${i}`), await at(`workHistory.position.${i}`)],
      [job.company, job.title],
    );
  // An employer's address is under the same labels as yours, which stays where it belongs.
  assert.equal(await at('public-site-address-line-1'), '12 Gower St');
  for (const i of [0, 1])
    for (const part of ['line-1', 'postal-code'])
      assert.equal(await at(`public-candidate-work-history-address-${i}-${part}`), '', `${part} of job ${i + 1}`);
  // What is left says whose address it is.
  const names = Object.keys(left(run));
  assert.ok(names.includes('Address Line 1 (first job entry)'), names.join(', '));
  assert.ok(names.includes('Address Line 1 (second job entry)'), names.join(', '));
  assert.ok(!names.includes('Address Line 1'), names.join(', '));
  await page.close();
});

test('Paylocity: every box of a job or a school goes with its own entry, whatever the page adds or says while it is filled', async () => {
  // Advantage Capital: "Company Website" took the second job's name, whose dates then went in the first job's entry; a
  // school with A-levels got "Bachelor" and the degree's date, once a note under "GPA" had come between its boxes.
  const education = [
    {
      ...{
        ...PROFILE.education[0],
        school: 'University College London',
        location: 'London',
        degree: 'BSc',
        gpa: '2:1',
      },
      ...{ startDate: '2024-09', endDate: `${new Date().getFullYear() + 1}-06` },
    },
    {
      ...{ school: 'Highbury Grove School', location: 'London', degree: 'A-Levels', field: 'Mathematics, Economics' },
      ...{ gpa: 'A*A*A', startDate: '2021-09', endDate: '2023-07' },
    },
  ];
  // The second time, both histories are emptied once the CV has gone up: their entries come late in the fill.
  const run = async (how) => {
    const page = await h.open(`paylocity.html?history&open${how}`);
    const { summary } = await fill(page);
    const at = (id) => value(page, `[id="${id}"]`);
    const shown = (id) => page.$eval(`[id="${id}"] .rw-input`, (el) => el.textContent);
    for (const [i, job] of PROFILE.experience.entries()) {
      assert.equal(await at(`workHistory.companyName.${i}`), job.company);
      assert.equal(await at(`workHistory.companyUrl.${i}`), '', 'nobody asked for its name there');
      assert.equal(await at(`txt-workHistory-startDate-${i}`), job.startDate.split('-').reverse().join('/'));
      const [country, city] = i ? ['United Kingdom', 'London'] : ['United States', 'San Francisco'];
      assert.equal(await at(`public-candidate-work-history-address-${i}-country`), country, `job ${i + 1}`);
      assert.equal(
        await at(`public-candidate-work-history-address-${i}-city`),
        city,
        'its box drawn anew by the country',
      );
    }
    const school = async (i) => [
      await at(`educationHistory.name.${i}`),
      ...(await Promise.all(['type', 'didYouGraduate', 'country'].map((k) => shown(`educationHistory.${k}.${i}`)))),
    ];
    assert.deepEqual(await school(0), ['University College London', 'College / University', 'No', 'UNITED KINGDOM']);
    assert.deepEqual(await school(1), ['Highbury Grove School', 'High School', 'Yes', 'UNITED KINGDOM']);
    // What "Yes" brings up is that school's own.
    assert.equal(await shown('educationHistory.degreeId.1'), 'High School');
    assert.equal(await at('txt-educationHistory-graduationDate-1'), '07/2023');
    // "Must be a numeric value": no class or A-level grade is one, and one left in would stop the form being sent.
    for (const i of [0, 1]) assert.equal(await at(`educationHistory.gpa.${i}`), '', `GPA ${i + 1}`);
    assert.ok(summary.unmatched.includes('GPA'), 'said');
    const sheet = await h.bg(
      (id) => globalThis.JTFBackground.handlers['jtf:sheet']({ tabId: id, asked: true }),
      await h.tabId(page),
    );
    const gpa = sheet.rows.filter((r) => /GPA/.test(r.question));
    assert.deepEqual(
      gpa.map((r) => [r.value, r.why]),
      [
        ['', 'grade'],
        ['', 'grade'],
      ],
    );
    await fill(page);
    for (const i of [0, 1]) assert.equal(await at(`educationHistory.gpa.${i}`), '', `GPA ${i + 1}, filled again`);
    await page.close();
  };
  await withProfile({ ...(await h.profile()), education }, async () => {
    await run('');
  });
  // A first is no GPA of 1.
  education[0].gpa = '1st';
  await withProfile({ ...(await h.profile()), education }, async () => {
    await run('&reads=0');
  });
});

test('a box that says it takes only a number keeps the one number an answer has, never one made of a grade', async () => {
  const page = await h.open('paylocity.html?history&open');
  await fill(page);
  const tab = await h.tabId(page);
  const put = (answer) =>
    h.bg(
      async ([tabId, said]) => {
        const [res] = await globalThis.JTF.api.scripting.executeScript({
          target: { tabId },
          args: [said],
          func: async (v) => {
            const { dom, fill: F } = globalThis.JTF;
            const field = dom.collect(document).find((f) => f.el.id === 'educationHistory.gpa.0');
            const res = await F.apply(field, v, { overwrite: true, history: [] });
            if (res.check) await F.repair(field, v, res.check, {});
            return field.el.value;
          },
        });
        return res.result;
      },
      [tab, answer],
    );
  assert.equal(await put({ text: '3 years', kind: 'text', candidates: ['3 years'] }), '3');
  assert.equal(await put({ text: '£30,000', kind: 'text', candidates: ['£30,000'] }), '30000');
  assert.equal(await put({ text: '1st', kind: 'class', candidates: ['1st'] }), '');
  assert.equal(
    await put({ text: '4 years', kind: 'text', candidates: ['4 years'] }),
    '4',
    'whatever it turned down before',
  );
  await page.close();
});

test('Paylocity: what the site reads in your CV takes the rows’ place, and each entry of yours still ends up in it once', async () => {
  // Its reading takes seconds ("Analyzing work history..."), under the dialog, or with no dialog under a veil, and then both
  // histories are emptied for what it found: too late for a look taken as the CV goes in.
  for (const how of ['reads=1', 'reads=0&open']) {
    const page = await h.open(`paylocity.html?history&${how}`);
    const { run } = await fill(page);
    const boxes = () =>
      page.$$eval('[id^="workHistory.companyName"], [id^="educationHistory.name"]', (els) => els.map((el) => el.value));
    const all = [...PROFILE.experience.map((e) => e.company), 'University of Cambridge'];
    assert.deepEqual(await boxes(), all, how);
    assert.doesNotMatch(run.message, /wasn’t added/, how);
    const { adds, deletes } = await state(page);
    assert.equal(deletes, 0);
    await fill(page);
    assert.deepEqual(await boxes(), all, `${how}, filled again`);
    assert.deepEqual((await state(page)).adds, adds, `${how}, filled again`);
    await page.close();
  }
});

test('a title in a <div>: the “+ Add” in its header or under its rows is its own, one further down the form is not', async () => {
  const see = async (how) => {
    const page = await h.open(`section-adds.html?${how}`);
    await fill(page);
    await fill(page);
    const boxes = await page.$$eval('.rows input', (els) => els.map((el) => el.value));
    const { adds, submits } = await state(page);
    assert.equal(submits, 0);
    await page.close();
    return { adds, boxes };
  };
  // Leathes Prior's card "Employment", and a list called "Education", over a form with an "+ Add" for its links alone.
  assert.deepEqual(await see('card'), { adds: [], boxes: [] });
  assert.deepEqual(await see('label'), { adds: [], boxes: [] });
  const jobs = PROFILE.experience.flatMap((e) => [e.company, e.title]);
  for (const how of ['header', 'foot'])
    assert.deepEqual(
      await see(how),
      { adds: ['school', 'job', 'job'], boxes: [...jobs, 'University of Cambridge', 'Bachelor of Science'] },
      how,
    );
});

test('BambooHR: “Please try uploading again” is an upload that failed, given the file once more, then said in those words', async () => {
  // All Options: “still being uploaded: wait until the page has it before you send”, of a file that never went.
  const page = await h.open('bamboohr.html?upload=fails');
  await page.waitForSelector('#state:not(:empty)');
  const { run } = await fill(page);
  assert.equal(left(run).Resume, 'the page says “Please try uploading again”: attach it yourself');
  assert.equal(await page.evaluate(() => globalThis.given.resume), 2, 'the file is offered once more, and no oftener');
  await page.close();

  // In other words, and in German; the first keeps the file's name in its box, which is no question. Then the resume, still.
  for (const [says, more] of [
    ['Something went wrong uploading your file', '&keeps'],
    ['Bitte laden Sie die Datei erneut hoch', ''],
  ]) {
    const other = await h.open(`bamboohr.html?upload=fails&says=${encodeURIComponent(says)}${more}`);
    await other.waitForSelector('#state:not(:empty)');
    const { run: again } = await fill(other);
    const resume = Object.entries(left(again)).filter(([, why]) => why.includes(says));
    assert.deepEqual(
      resume.map(([question, why]) => [/^Resume( file)?$/.test(question), why]),
      [[true, `the page says “${says}”: attach it yourself`]],
      JSON.stringify(left(again)),
    );
    await other.close();
  }

  const once = await h.open('bamboohr.html?upload=once');
  await once.waitForSelector('#state:not(:empty)');
  const second = await fill(once);
  assert.equal(left(second.run).Resume, undefined);
  assert.equal((await state(once)).resume, 'ada_cv.pdf');
  await once.close();
});

test('a list whose server names its choices its own way: the “No” in it is an answer, and nothing is left of it', async () => {
  // SMBC (Yello): select2 kept an <option> with no words behind its "No", which was called empty and opened five times.
  await withProfile({ compliance: { previouslyEmployed: 'No' } }, async () => {
    const page = await h.open('yello-lists.html?several');
    await page.waitForSelector('#state:not(:empty)');
    const { run } = await fill(page);
    const s = await state(page);
    assert.equal(s.employed, '1392');
    assert.match(await text(page, '#select2-select_245-container'), /^×\s*No$/);
    assert.equal(s.opened, 1, 'opened once');
    assert.deepEqual(left(run), {}, 'nor is the list of several, chosen before the fill');
    assert.deepEqual(s.offices, ['2101', '2102']);
    assert.equal(s.submits, 0);
    // Nothing of it is asked for or opened again.
    await fill(page);
    assert.equal((await state(page)).opened, 1);
    await page.close();
  });
});

test('a date the form can’t take is still said once the check after the fill has run', async () => {
  // Control Risks (Workable): "Period September 2024", and neither the last notice nor the popup said what was missing.
  const end = `${new Date().getFullYear() + 1}-06`;
  await withProfile({ education: [{ ...PROFILE.education[0], startDate: '2024-09', endDate: end }] }, async () => {
    const page = await h.open('workable.html');
    const { run } = await fill(page);
    assert.match(run.message, /The form takes no date still to come: “[^”]+” \(June \d{4}\) isn’t in it\./);
    // Filled again, the entry it saved is as short of its date as it was. Undone, there is nothing to say of it.
    assert.match((await fill(page)).run.message, /The form takes no date still to come/);
    await h.handler('jtf:undo', page);
    assert.doesNotMatch((await fill(page)).run.message, /takes no date/);
    await page.close();
  });
});

test('“If yes, please explain” under each of four questions is asked for each, once its question is answered', async () => {
  // Norwest: the first, asked in the first round, had the three the AI's own “Yes” called for taken as asked already.
  const from = ai.calls.length;
  const page = await h.open('norwest.html');
  await fill(page);
  const asked = askedSince(from).filter((q) => q.question === 'If yes, please explain');
  assert.equal(new Set(asked.map((q) => q.follows.question)).size, 4, JSON.stringify(asked));
  for (const id of ['business', 'boards', 'continue']) {
    assert.equal(await value(page, `#question_${id}`), 'Yes');
    assert.notEqual(await value(page, `#question_${id}-why`), '', id);
  }
  assert.equal((await state(page)).submits, 0);
  await page.close();

  // Each question drawn once the one before is answered, and its box required: the last is the check's to ask.
  const turns = await h.open('norwest.html?must&turns');
  const { run } = await fill(turns);
  assert.deepEqual(left(run), {});
  for (const id of ['age', 'business', 'boards', 'continue', 'offers'])
    assert.notEqual(await value(turns, `#question_${id}-why`), '', id);
  await turns.close();
});

const SCHOOLS = [
  {
    ...PROFILE.education[0],
    school: 'University College London',
    degree: 'BSc',
    field: 'Economics',
    startDate: '2024-09',
    endDate: '2027-06',
  },
  {
    school: 'Highbury Grove School',
    degree: 'A-Levels',
    field: 'Mathematics',
    startDate: '2022-09',
    endDate: '2024-06',
  },
];

test('a school its list hasn’t got: “School Not Listed” where the list has that, else the entry JobToFill added is said', async () => {
  await withProfile({ education: SCHOOLS }, async () => {
    // Pinterest's list has no "Other": the second entry, which JobToFill had added, stood without a school.
    const page = await h.open('greenhouse-education.html?entries=1&add&other=School%20Not%20Listed');
    const { run } = await fill(page);
    const s = await state(page);
    assert.deepEqual(
      [s['school--0'], s['school--1'], s['degree--1']],
      ['UCL (University College London)', 'School Not Listed', 'High School'],
    );
    assert.equal(left(run)['School (second education entry)'], undefined);
    await page.close();

    const bare = await h.open('greenhouse-education.html?entries=1&add&other=');
    const second = await fill(bare);
    assert.equal((await state(bare))['school--1'], undefined);
    assert.equal(
      left(second.run)['School (second education entry)'],
      'JobToFill couldn’t find yours in its list: choose the nearest, or remove this entry, which JobToFill added',
    );
    await bare.close();
  });
});

test('the outline goes round a list’s whole box, though the chip in it makes it a line taller', async () => {
  // Harris Associates' Race/Ethnicity: a purple line under the chip, where the other lists had a box.
  await withProfile({ eeo: { ...PROFILE.eeo, race: 'White' } }, async () => {
    const page = await h.open('greenhouse-education.html?entries=1&race');
    await fill(page);
    assert.match(String((await state(page)).question_race), /^White/);
    assert.equal(
      await page.$eval('#question_race', (el) => el.closest('[data-jtf-hl]')?.className),
      'select__container',
    );
    await page.close();
  });
});

/** How much of each side of an element's outline is there to see, 0 to 1, by the colours of a picture of it. */
async function outlineSeen(page, selector) {
  await page.$eval(selector, (el) => el.scrollIntoView({ block: 'center' }));
  const shot = Buffer.from(await page.screenshot({ type: 'png' })).toString('base64');
  return page.$eval(
    selector,
    async (el, shot) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const g = canvas.getContext('2d');
      g.drawImage(img, 0, 0);
      const ours = [
        [124, 92, 255],
        [234, 145, 12],
      ];
      const lit = (x, y) => {
        const [r, green, b] = g.getImageData(Math.round(x), Math.round(y), 1, 1).data;
        return ours.some((c) => Math.abs(c[0] - r) + Math.abs(c[1] - green) + Math.abs(c[2] - b) < 60);
      };
      // Looked for from 3px outside each side to 3px inside it, along its middle.
      const near = [-3, -2, -1, 0, 1, 2, 3];
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      const along = Array.from({ length: 21 }, (_, i) => 0.2 + (0.6 * i) / 20);
      const share = (at) => along.filter((f) => near.some((d) => lit(...at(f, d)))).length / along.length;
      return {
        top: share((f, d) => [left + f * width, top + d]),
        right: share((f, d) => [right + d, top + f * height]),
        bottom: share((f, d) => [left + f * width, bottom + d]),
        left: share((f, d) => [left + d, top + f * height]),
      };
    },
    shot,
  );
}

test('an outline is whole: round an upload’s drop zone, a tick box under its words, and inside a section that cuts it off', async () => {
  // Squarepoint: a line over and one under the ticked options and the word "Resume*"; Dayforce (Corient): one to the right
  // of the words "Not Completed" and one under them.
  const education = [{ ...PROFILE.education[0], startDate: '2025-09', endDate: '2031-06' }];
  await withProfile({ education, job: { ...PROFILE.job, locations: 'London' } }, async () => {
    const page = await h.open('outlines.html');
    await fill(page);
    const around = (selector) =>
      page.$eval(selector, (el) => (el.closest('[data-jtf-hl]') || { className: 'none' }).className);
    assert.match(await around('#resume'), /^zone/, 'the drop zone, not the word over it');
    assert.match(
      await around('[id$="_notCompleted"]'),
      /^ant-checkbox /,
      'the box itself, not the words cut off over it',
    );
    // One see-through in a web component, with nothing round it but the component's own shadow root.
    const component = await page.$eval('#adult', (el) => !!el.shadowRoot.querySelector('[data-jtf-hl]'));
    assert.ok(component, 'its words');
    for (const box of ['#edge', '.zone', '.option:has(:checked)', '#q2', '[id$="_degreeName"]', '.ant-checkbox']) {
      const seen = await outlineSeen(page, box);
      for (const side of Object.keys(seen)) assert.ok(seen[side] > 0.5, `${box}: ${side} ${JSON.stringify(seen)}`);
    }
    await page.close();
  });
});

test('a question the page emptied goes by the name it has in the rest of the popup (D.A. Davidson)', async () => {
  await withProfile({}, async () => {
    const page = await h.open('outlines.html');
    await fill(page);
    const licensed =
      'Are you presently licensed in the insurance or securities industry? If so, are the disclosures on your Form U-4 up to date?';
    const run = await h.bg(
      async ([id, question]) => {
        const { handlers, runStatus } = globalThis.JTFBackground;
        await handlers['jtf:emptied']({ fields: [{ question, why: 'emptied' }] }, { tab: { id } });
        return runStatus(id);
      },
      [await h.tabId(page), licensed],
    );
    assert.ok(
      left(run)['Are you presently licensed in the insurance or securities industry?…'],
      JSON.stringify(run.left),
    );
    await page.close();
  });
});

test('a list that takes several gets one where the page asks for one (Tudor Group)', async () => {
  // "London, United Kingdom" and "New York, NY" went in over "Choose one of our office locations."
  await withProfile({ job: { ...PROFILE.job, locations: 'London, New York' } }, async () => {
    const page = await h.open('greenhouse-education.html?entries=1&office');
    await fill(page);
    assert.deepEqual((await state(page)).question_office, ['London, United Kingdom']);
    // Filled again, with your answers written over what is there: still the one, and in place of one that isn't yours.
    await h.setSettings({ overwrite: true });
    await fill(page);
    assert.deepEqual((await state(page)).question_office, ['London, United Kingdom']);
    await page.click('[aria-label^="Remove London"]');
    await page.click('#question_office');
    await page.keyboard.type('Singapore');
    await page.keyboard.press('Enter');
    assert.deepEqual((await state(page)).question_office, ['Singapore']);
    await fill(page);
    await h.setSettings({ overwrite: false });
    assert.deepEqual((await state(page)).question_office, ['London, United Kingdom']);
    await page.close();
    // Not said, both do.
    const any = await h.open('greenhouse-education.html?entries=1&office=any');
    await fill(any);
    assert.deepEqual((await state(any)).question_office, ['London, United Kingdom', 'New York, NY']);
    await any.close();
  });
});
