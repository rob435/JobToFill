// The letter studio shows why: what each paragraph of the letter rests on (and what it couldn't find), where the CV
// shows what the job asks for and what it doesn't, and each change to the CV with its old and new wording.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PROFILE, launch, until } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

// A picture of the studio at each point, for looking at: SHOTS=<directory>.
const SHOTS = process.env.SHOTS || '';

const CV = {
  name: 'Ada Lovelace',
  sections: [
    {
      title: 'Experience',
      entries: [
        {
          heading: 'Analytical Engines Inc',
          right: '2020 – present',
          subheading: 'Senior Engineer',
          bullets: [
            'Cut manual checks for the operations team from 3 hours to 20 minutes',
            'Built a reconciliation tool in Python that checks 40,000 trades a night',
          ],
        },
        {
          heading: 'Babbage Labs',
          right: '2016 – 2020',
          subheading: 'Engineer',
          bullets: [
            'Wrote data quality tests for the settlement pipeline in SQL',
            'Explained breaks to traders and engineers every morning',
          ],
        },
      ],
    },
    { title: 'Skills', lines: [{ label: 'Programming', text: 'SQL, Python, Mathematics' }] },
  ],
};
const [work, skills] = structuredClone(CV.sections);
work.entries[0].bullets = [
  'Built a trade reconciliation tool in Python that checks 40,000 trades a night',
  'Cut manual checks for the operations team from 3 hours to 20 minutes',
];
skills.lines[0].text = 'Python, SQL, Mathematics';
const TAILORED = {
  name: 'Ada Lovelace',
  sections: [work, skills],
  matches: [
    {
      need: 'Reconciling trades and positions every day',
      entry: 'Analytical Engines Inc',
      quote: 'Built a reconciliation tool in Python that checks 40,000 trades a night',
    },
    {
      need: 'Explaining breaks to traders clearly',
      entry: 'Babbage Labs',
      quote: 'Explained breaks to traders and engineers every morning',
    },
  ],
  changes: [
    {
      where: 'Analytical Engines Inc',
      what: '“reconciliation tool” → “trade reconciliation tool”',
      why: 'the posting asks for people who reconcile trades',
    },
  ],
};

const LETTER = {
  salutation: 'Dear Acme Capital Recruitment Team,',
  paragraphs: [
    {
      evidence: ['Senior Engineer'],
      posting: ['Reconcile trades and positions every day'],
      text: 'I am applying for the Operations Analyst role in London. I am a Senior Engineer at Analytical Engines Inc, where reconciling trades is most of my day.',
    },
    {
      evidence: [
        'Built a reconciliation tool in Python that checks 40,000 trades a night',
        'from 3 hours to 20 minutes',
      ],
      posting: [],
      text: 'At Analytical Engines I built a reconciliation tool in Python that checks 40,000 trades a night, and I cut the operations team’s manual checks from 3 hours to 20 minutes. Getting the details right before they cause losses is the work I enjoy.',
    },
    {
      evidence: ['Explained breaks to traders and engineers every morning', 'Trained the whole settlement desk'],
      posting: [],
      text: 'At Babbage Labs I wrote data quality tests for the settlement pipeline in SQL and explained breaks to traders and engineers every morning, so clear communication about what went wrong is part of how I work.',
    },
    {
      evidence: [],
      posting: [],
      text: 'I would welcome the chance to join Acme Capital in London. Thank you for considering my application.',
    },
  ],
  closing: 'Yours sincerely,',
};

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await mockAi({
    replies: {
      analyse: {
        company: 'Acme Capital',
        role: 'Operations Analyst',
        location: 'London',
        keywords: ['Python', 'SQL', 'VBA'],
        requirements: ['Python or SQL'],
        screens: [
          { need: 'Reconciling trades and positions every day', must: true },
          { need: 'Explaining breaks to traders clearly', must: true },
          { need: 'Macros in VBA', must: true },
        ],
        isPosting: true,
      },
      letter: LETTER,
      cv: TAILORED,
    },
  });
  const profileId = await h.setProfile(PROFILE);
  await h.bg(
    async ([id, url, cvMaster]) => {
      const { store } = globalThis.JTF;
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: url, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(id, { minWords: 80, cvMaster });
    },
    [profileId, ai.url, CV],
  );
});

after(async () => {
  await h.close();
  await ai.close();
});

const shoot = async (studio, name, selector) => {
  if (!SHOTS) return;
  for (const [colorScheme, width] of [
    ['light', 1280],
    ['dark', 1280],
    ['light', 390],
    ['dark', 390],
  ]) {
    await studio.page.emulateMedia({ colorScheme });
    await studio.page.setViewportSize({ width, height: 900 });
    await studio.call((s) => {
      document.querySelector(s).scrollIntoView({ block: 'start' });
      scrollBy(0, -70);
    }, selector);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await studio.page.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}-${width}.png`) });
  }
};

/** The panel of what each paragraph rests on, as it reads. */
const panel = (studio) =>
  studio.call(() => ({
    hidden: document.querySelector('#why').hidden,
    title: document.querySelector('#why summary').textContent,
    items: [...document.querySelectorAll('#why-body li')].map((li) => ({
      start: li.querySelector('.why-start').textContent,
      rows: [...li.querySelectorAll('.why-row')].map((r) => [
        r.firstChild.textContent,
        ...[...r.querySelectorAll('q')].map((q) => q.textContent),
      ]),
      notes: [...li.querySelectorAll('p')].map((p) => p.textContent),
      here: li.classList.contains('here'),
    })),
  }));

test('the letter says what each paragraph rests on, and goes on saying it as you edit', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  const url = `studio/studio.html?tab=${await h.tabId(apply)}`;
  let studio = await h.extPage(url);
  try {
    await until(studio.call, () => !document.querySelector('#editor').hidden, null, 40000);
    let why = await panel(studio);
    assert.equal(why.title, 'What each paragraph rests on: 1 to check');
    assert.match(why.items[0].start, /^“I am applying for the Operations Analyst role in/);
    assert.deepEqual(why.items[0].rows, [
      ['You', 'Senior Engineer'],
      ['The job', 'Reconcile trades and positions every day'],
    ]);
    assert.deepEqual(why.items[1].rows[0].length, 3, 'both quotes');
    assert.match(why.items[2].notes[0], /rests on “Trained the whole settlement desk”, which isn’t in your material/);
    assert.match(why.items[3].notes[0], /^No quote was given for this one/);
    const checks = () => studio.call(() => [...document.querySelectorAll('#checks li')].map((li) => li.textContent));
    assert.ok(
      (await checks()).some((t) =>
        /^Check paragraph 3 is true: it rests on “Trained the whole settlement desk”/.test(t),
      ),
      (await checks()).join('\n'),
    );
    await studio.call(() => (document.querySelector('#why').open = true));
    await shoot(studio, 'letter-why', '#checks');

    // By keyboard alone: the list opens, and each paragraph's opening is the next stop.
    if (SHOTS) {
      await studio.call(() => document.querySelector('#why summary').focus());
      await studio.page.keyboard.press('Tab');
      await studio.page.screenshot({ path: path.join(SHOTS, 'letter-why-focus.png') });
    }

    // A paragraph's opening brings it up in the letter, and marks it in the list.
    await studio.call(() => document.querySelectorAll('.why-start')[1].click());
    const picked = await studio.call(() => {
      const box = document.querySelector('#body');
      return box.value.slice(box.selectionStart, box.selectionEnd);
    });
    assert.equal(picked, LETTER.paragraphs[1].text);
    assert.deepEqual(
      (await panel(studio)).items.map((i) => i.here),
      [false, true, false, false],
    );

    // One paragraph gone, one changed, one of your own: each keeps what it rested on, and the doubt goes with its words.
    await studio.call(() => {
      const box = document.querySelector('#body');
      const [a, b, c, d] = box.value.split('\n\n');
      const mine = 'My brother plays chess for the county, which has nothing to do with it.';
      box.value = [b, c.replace(' every morning', ''), mine, d].join('\n\n');
      void a;
      box.dispatchEvent(new Event('input'));
    });
    await until(async () => (await panel(studio)).title === 'What each paragraph rests on', null, null, 10000);
    const after = async (tab) => {
      why = await panel(tab);
      assert.equal(why.items[0].rows[0].length, 3);
      assert.match(why.items[1].notes[0], /^You’ve changed this one/);
      assert.deepEqual(why.items[1].rows, [['You', 'Explained breaks to traders and engineers every morning']]);
      assert.deepEqual(why.items[2].notes, ['Your own words: nothing was looked up for it.']);
      assert.ok(!(await checks()).some((t) => /Check paragraph/.test(t)));
    };
    await after(studio);
    // And when the letter is opened again.
    await until(
      h.bg,
      async () => (await globalThis.JTF.store.getLetters())[0].letter.paragraphs[2].startsWith('My brother'),
      null,
      10000,
    );
    await studio.close();
    studio = await h.extPage(url);
    await until(studio.call, () => !!document.querySelector('#previous button'), null, 30000);
    await studio.call(() => document.querySelector('#previous button').click());
    await until(studio.call, () => !document.querySelector('#editor').hidden, null, 10000);
    await after(studio);
  } finally {
    await studio.close();
    await apply.close();
  }
});

test('the CV shows what they want beside where it says so, what it lacks, and each change in both wordings', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  const { call } = studio;
  try {
    // (The test above left a letter for this job: write another.)
    await until(
      call,
      () => {
        const again = [...document.querySelectorAll('#previous button')].find(
          (b) => b.textContent === 'Write a new one',
        );
        if (again) again.click();
        return !document.querySelector('#editor').hidden;
      },
      null,
      40000,
    );
    await call(() => document.querySelector('#cv-make').click());
    await until(call, () => !document.querySelector('#cv-result').hidden, null, 20000);
    const cv = await call(() => {
      const texts = (s, root = document) => [...root.querySelectorAll(s)].map((x) => x.textContent);
      return {
        needs: document.querySelector('#cv-needs summary').textContent,
        rows: [...document.querySelectorAll('#cv-needs li')].map((li) => [li.className, ...texts('.need, .proof', li)]),
        note: texts('#cv-needs p'),
        title: document.querySelector('#cv-changes-title').textContent,
        groups: texts('#cv-changes h3'),
        changes: [...document.querySelectorAll('#cv-changes li')].map((li) => ({
          wording: [...li.querySelectorAll('.wording')].map((w) => [...w.children].map((c) => c.textContent)),
          marked: texts('del, ins', li),
          notes: texts('p', li),
        })),
      };
    });
    assert.equal(cv.needs, 'What they want, and where your CV shows it: 2 shown, 1 not');
    assert.deepEqual(cv.rows[1], [
      '',
      'Explaining breaks to traders clearly',
      'Babbage LabsExplained breaks to traders and engineers every morning',
    ]);
    assert.deepEqual(cv.rows[2], ['gap', 'Macros in VBA', 'No line of your CV shows it']);
    assert.match(cv.note[0], /^They call this one essential\. .* if you don’t have it, expect to be asked\.$/);
    assert.match(cv.title, /^What changed: 3 changes$/);
    assert.deepEqual(cv.groups, ['Analytical Engines Inc', 'Programming']);
    const [reworded, moved, order] = cv.changes;
    assert.deepEqual(reworded.wording, [
      ['Before', 'Built a reconciliation tool in Python that checks 40,000 trades a night'],
      ['After', 'Built a trade reconciliation tool in Python that checks 40,000 trades a night'],
    ]);
    assert.deepEqual(reworded.marked, ['trade']);
    assert.deepEqual(reworded.notes, ['Why: the posting asks for people who reconcile trades']);
    assert.match(moved.notes[0], /^Moved to the top: “Built a trade reconciliation tool/);
    assert.deepEqual(moved.notes.length, 1, 'the reason is given once');
    assert.deepEqual(order.wording.length, 2);
    await call(() => (document.querySelector('#cv-changes').parentElement.open = true));
    await shoot(studio, 'cv-why', '#cv-card');
  } finally {
    await studio.close();
    await apply.close();
  }
});
