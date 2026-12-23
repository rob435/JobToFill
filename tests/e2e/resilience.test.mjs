// Fault injection on a local form. Assert the browser's value, not just the extension's report.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, PROFILE, value, typeInto } from './harness.mjs';

let h;
before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
});
after(async () => h.close());

async function form(t, html) {
  const page = await h.open('ai-questions-grow.html');
  t.after(() => page.close());
  if (html)
    await page.$eval(
      'form',
      (f, s) => {
        f.innerHTML = s;
      },
      html,
    );
  return page;
}
async function pending(page) {
  const id = await h.tabId(page);
  const project = await h.bg(async (id) => {
    const { profile, settings } = await globalThis.JTF.store.getActive();
    const frames = await globalThis.JTFBackground.callFrames(id, 'pending', [{ profile, settings, ai: false }], [0]);
    return frames[0].items.find((i) => i.question.includes('project you are proud of'));
  }, id);
  assert.ok(project, 'project question reached the AI queue');
  const answer = { id: project.id, question: project.question, value: 'A timing engine.', kind: 'text' };
  return (patch = {}) =>
    h.bg(
      async ([id, a]) =>
        (await globalThis.JTFBackground.callFrames(id, 'applyAnswers', [[a], { settings: {} }], [0]))[0],
      [id, { ...answer, ...patch }],
    );
}

test('a native select loses an option in a dependent refresh and must not pick the new occupant of its index', async (t) => {
  const page = await form(
    t,
    '<label for="state">State</label><select id="state" autocomplete="address-level1"><option value="">Select...</option><option value="CA">California</option><option value="CO">Colorado</option></select>',
  );
  await page.$eval('#state', (el) =>
    el.addEventListener(
      'change',
      () => {
        if (el.value === 'CA') el.selectedOptions[0].remove();
      },
      { once: true },
    ),
  );
  const result = await h.fill(page);
  assert.equal(await value(page, '#state'), '');
  assert.ok(result.check?.length || result.unmatched?.length, JSON.stringify(result));
});

test('a frame that goes away is said to be gone, and the run carries on with the rest', async (t) => {
  // Capula's Workable form: "error: Frame with ID 118 was removed." once the form was nearly done.
  const page = await form(t);
  const tabId = await h.tabId(page);
  // One frame after another, each there for a moment.
  await page.evaluate(() =>
    setInterval(() => {
      document.querySelector('iframe')?.remove();
      document.body.appendChild(document.createElement('iframe')).srcdoc = '<label>Search <input name="q"></label>';
    }, 30),
  );
  const states = await h.bg(
    async ([id, frames]) => {
      const { profile } = await globalThis.JTF.store.getActive();
      return globalThis.JTFBackground.callFrames(id, 'stepState', [{ profile }], frames);
    },
    [tabId, [0, 999999]],
  );
  assert.deepEqual(
    states.map((s) => [s.frameId, s.error, s.away]),
    [
      [0, undefined, undefined],
      [999999, undefined, true],
    ],
  );
  for (let i = 0; i < 3; i++) {
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const run = await h.bg(async (id) => {
      const out = await globalThis.JTFBackground.checkAndFix(id, {}).catch((err) => ({ error: String(err) }));
      return out.error || null;
    }, tabId);
    assert.equal(run, null);
  }
});

test('frames that come and go while they are read never keep a call waiting for good', async (t) => {
  // Adverts taking turns: Firefox sometimes never answers for a frame that goes while a script runs in it, so that a
  // fill never ended. One time in three here, so it is asked often.
  const page = await form(t);
  await page.evaluate(() =>
    setInterval(() => {
      document.querySelector('iframe')?.remove();
      document.body.appendChild(document.createElement('iframe')).srcdoc = '<label>Search <input name="q"></label>';
    }, 30),
  );
  const answered = await h.bg(
    async (id) => {
      const slow = async () => {
        await new Promise((done) => setTimeout(done, 60));
        return location.href;
      };
      const ask = () => globalThis.JTFBackground.execute(id, null, { func: slow });
      const said = [];
      for (let i = 0; i < 12; i++) {
        const got = await Promise.race([ask(), new Promise((done) => setTimeout(() => done(null), 6000))]);
        said.push(!!got && got.some((r) => r.frameId === 0 && r.result));
        if (!got) break;
      }
      return said;
    },
    await h.tabId(page),
  );
  assert.deepEqual(answered, Array(12).fill(true));
});

test('a question that has its answer isn’t asked again box by box: Lever’s “Custom” beside your pronouns', async (t) => {
  // jobs.lever.co (Woven by Toyota): ticking "Custom" unticks the pronouns already given.
  const pronoun = (v) =>
    `<li class="column"><label><input type="checkbox" name="pronouns" value="${v}"><span>${v}</span></label></li>`;
  const page = await form(
    t,
    `<label for="email">Email</label><input id="email" type="email" autocomplete="email">
     <label for="resume">Resume/CV</label><input id="resume" type="file" name="resume">
     <div class="application-question"><div class="application-label">Pronouns</div><div class="application-field">
     <ul id="candidatePronounsCheckboxes">${['He/him', 'She/her', 'They/them', 'Use name only'].map(pronoun).join('')}<hr>
     <li><label><input type="checkbox" value="Custom" id="customPronounsOption"><span>Custom</span></label><input id="customPronounsTextField" style="display:none" type="text" placeholder="Write here..." name="pronouns"></li></ul></div></div>
     <ul id="other"><li><label><input type="checkbox" name="langs" value="Python">Python</label></li><li><label><input type="checkbox" name="langs" value="Java">Java</label></li></ul>
     <label for="why">What would you like to work on?</label><textarea id="why"></textarea>`,
  );
  await h.fill(page);
  const [frame] = await h.bg(
    async (id) => {
      const { profile, settings } = await globalThis.JTF.store.getActive();
      return globalThis.JTFBackground.callFrames(id, 'pending', [{ profile, settings, ai: false }], [0]);
    },
    await h.tabId(page),
  );
  assert.equal(await page.$eval('[value="She/her"]', (el) => el.checked), true);
  const asked = frame.items.map((i) => i.question);
  assert.ok(asked.includes('What would you like to work on?'), asked.join(' | '));
  assert.ok(!asked.includes('Custom'), asked.join(' | '));
});

test('an unavailable optgroup is not a selectable answer', async (t) => {
  const page = await form(
    t,
    '<label for="state">State</label><select id="state" autocomplete="address-level1"><option value="">Select...</option><optgroup disabled label="Not recruiting"><option value="CA">California</option></optgroup><option value="CO">Colorado</option></select>',
  );
  await h.fill(page);
  assert.equal(await value(page, '#state'), '');
});

test('Undo after a placeholder disappears never restores an unrelated first option', async (t) => {
  const page = await form(
    t,
    '<label for="state">State</label><select id="state" autocomplete="address-level1"><option value="">Select...</option><option value="CO">Colorado</option><option value="CA">California</option></select>',
  );
  await page.$eval('#state', (el) => el.addEventListener('change', () => el.options[0].remove(), { once: true }));
  await h.fill(page);
  assert.equal(await value(page, '#state'), 'CA');
  await h.handler('jtf:undo', page);
  assert.equal(await page.$eval('#state', (e) => e.selectedIndex), -1);
});

test('Undo keeps the applicant’s later correction and restores untouched fields', async (t) => {
  const page = await form(
    t,
    '<label>First name<input name="first_name"></label><label>Last name<input name="last_name"></label>',
  );
  await h.fill(page);
  assert.equal(await value(page, '[name=first_name]'), 'Ada');
  await typeInto(page, '[name=first_name]', 'Ada Maria');
  await h.handler('jtf:undo', page);
  assert.equal(await value(page, '[name=first_name]'), 'Ada Maria');
  assert.equal(await value(page, '[name=last_name]'), '');
});

test('an identity field must never receive the prefix of a longer email or profile URL', async (t) => {
  const page = await form(
    t,
    '<label>Email address<input name="email" type="email" maxlength="12"></label><label>LinkedIn URL<input name="linkedin" maxlength="15"></label>',
  );
  const report = await h.fill(page);
  assert.equal(await value(page, '[name=email]'), '');
  assert.equal(await value(page, '[name=linkedin]'), '');
  assert.ok(report.unmatched?.length || report.check?.length, JSON.stringify(report));
});

test('a site truncating an email in its input handler cannot pass read-back', async (t) => {
  const page = await form(t, '<label>Email address<input name="email" type="email"></label>');
  await page.$eval('input', (e) =>
    e.addEventListener('input', () => {
      e.value = e.value.slice(0, 13);
    }),
  );
  const report = await h.fill(page);
  assert.ok(report.check?.length, JSON.stringify(report));
});

for (const [name, change] of [
  ['a new job on the same single-page site', () => history.pushState(null, '', '/jobs/999/apply')],
  [
    'a late instruction prohibiting AI',
    () => {
      const note = document.createElement('p');
      note.id = 'directions';
      note.textContent = 'Do not use AI to write your response.';
      document.querySelector('#qb').before(note);
      document.querySelector('#qb').setAttribute('aria-describedby', 'directions');
    },
  ],
  [
    'a newly hidden field',
    () => {
      document.querySelector('#qb').closest('div').hidden = true;
    },
  ],
  [
    'a reduced answer limit',
    () => {
      document.querySelector('#qb').maxLength = 4;
    },
  ],
  [
    'a disabled control',
    () => {
      document.querySelector('#qb').disabled = true;
    },
  ],
  [
    'a change of section',
    () => {
      const box = document.querySelector('#qb').parentNode;
      const fs = document.createElement('fieldset');
      fs.innerHTML = '<legend>Prior employment at a different organisation</legend>';
      box.before(fs);
      fs.append(box);
    },
  ],
]) {
  test('a pending answer waits for a fresh read after ' + name, async (t) => {
    const page = await form(t);
    const apply = await pending(page);
    await page.evaluate(change);
    const result = await apply();
    assert.equal(await value(page, '#qb'), '');
    assert.equal(result.filled, 0);
  });
}

test('Undo invalidates a delayed answer even when the question is unchanged', async (t) => {
  const page = await form(t);
  await h.fill(page);
  const apply = await pending(page);
  await h.handler('jtf:undo', page);
  const result = await apply();
  assert.equal(await value(page, '#qb'), '');
  assert.equal(result.filled, 0);
});

test('the answer is never redirected to a different question by its return payload', async (t) => {
  const page = await form(t);
  const apply = await pending(page);
  const result = await apply({ question: 'Which team would you most like to join, and why?' });
  assert.equal(result.filled, 0);
  assert.equal(await value(page, '#qc'), '');
});

test('a unique equivalent re-render still receives its intended answer exactly once', async (t) => {
  const page = await form(t);
  const apply = await pending(page);
  await page.$eval('#qb', (el) => el.replaceWith(el.cloneNode(true)));
  assert.equal((await apply()).filled, 1);
  assert.equal(await value(page, '#qb'), 'A timing engine.');
  await typeInto(page, '#qb', '');
  assert.equal((await apply()).filled, 0);
  assert.equal(await value(page, '#qb'), '');
});

test('a partial content script load recovers before dispatch and fills the form once', async (t) => {
  const page = await form(t, '<label>First name<input name="first_name"></label>');
  await page.$eval('input', (el) =>
    el.addEventListener('change', () => (el.dataset.count = String(Number(el.dataset.count || 0) + 1))),
  );
  await h.bg(
    async (tabId) => {
      await globalThis.JTFBackground.ensureInjected(tabId);
      await globalThis.JTF.api.scripting.executeScript({
        target: { tabId },
        func: () => {
          delete globalThis.JTF.matcher;
        },
      });
    },
    await h.tabId(page),
  );
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, 'input'), 'Ada');
  assert.equal(await page.$eval('input', (el) => el.dataset.count), '1');
});

test('a correction typed into an earlier field during the fill survives verification and Undo', async (t) => {
  const page = await form(
    t,
    '<label>First name<input name="first_name"></label><label>Last name<input name="last_name"></label>',
  );
  await page.$eval('[name=last_name]', (el) =>
    el.addEventListener(
      'input',
      () => {
        const first = document.querySelector('[name=first_name]');
        first.focus();
        first.select();
        document.execCommand('insertText', false, 'Augusta');
        first.blur();
      },
      { once: true },
    ),
  );
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '[name=first_name]'), 'Augusta');
  assert.equal(await value(page, '[name=last_name]'), 'Lovelace');
  await h.handler('jtf:undo', page);
  assert.equal(await value(page, '[name=first_name]'), 'Augusta');
  assert.equal(await value(page, '[name=last_name]'), '');
});

// A dropdown that needs to wait for the employer’s choices, even without a loading animation.
// Exercise the exact read-then-pick operation used on the second pass.
async function menuResult(t, mode) {
  const page = await form(
    t,
    '<label for="team">Department</label><button id="team" type="button" role="combobox" aria-expanded="false" aria-controls="teams">Select a team</button><ul id="teams" role="listbox" hidden style="min-height:40px"></ul>',
  );
  await page.evaluate((delayed) => {
    const menu = document.getElementById('teams');
    const box = document.getElementById('team');
    const close = () => {
      box.setAttribute('aria-expanded', 'false');
      menu.hidden = true;
    };
    box.onclick = () => {
      if (!menu.hidden) return close();
      menu.hidden = false;
      box.setAttribute('aria-expanded', 'true');
      const populate = () => {
        menu.innerHTML =
          '<li role="option" data-value="A">Finance</li><li role="option" data-value="B">Engineering</li>';
      };
      if (delayed) setTimeout(populate, 420);
      else populate();
    };
    menu.onclick = (e) => {
      box.textContent = e.target.textContent;
      close();
    };
    box.onkeydown = (e) => {
      if (e.key === 'Escape') close();
    };
  }, mode === 'slow');
  const tabId = await h.tabId(page);
  return h.bg(
    async ([tabId, mode]) => {
      await globalThis.JTFBackground.ensureInjected(tabId);
      const [res] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId },
        args: [mode],
        func: async (mode) => {
          const { dom, fill } = globalThis.JTF;
          const team = dom.collect(document).find((f) => f.el.id === 'team');
          const menu = await fill.openAndRead(team);
          const choice = menu.options.find((o) => o.text === 'Engineering');
          if (mode === 'recycled') choice.el.textContent = 'Marketing';
          if (mode === 'renumbered') choice.el.dataset.value = 'C';
          if (mode === 'disabled') choice.el.setAttribute('aria-disabled', 'true');
          if (mode === 'redrawn') choice.el.replaceWith(choice.el.cloneNode(true));
          const picked = await menu.pick(choice);
          await menu.close();
          return { picked, shown: team.el.textContent };
        },
      });
      return res.result;
    },
    [tabId, mode],
  );
}
for (const mode of ['slow', 'recycled', 'renumbered', 'disabled', 'redrawn']) {
  test('a custom dropdown with a ' + mode + ' option only takes the exact choice the matcher saw', async (t) => {
    const picked = mode === 'slow' || mode === 'redrawn';
    assert.deepEqual(await menuResult(t, mode), { picked, shown: picked ? 'Engineering' : 'Select a team' });
  });
}

test('a choice disabled by an earlier answer cannot be forced by the click fallback or repair', async (t) => {
  const page = await form(
    t,
    '<label>First name<input id="first"></label><fieldset><legend>Are you willing to relocate?</legend><label><input name="move" type="radio" value="yes">Yes</label><label><input name="move" type="radio" value="no">No</label></fieldset>',
  );
  const id = await h.tabId(page);
  const state = await h.bg(async (tabId) => {
    await globalThis.JTFBackground.ensureInjected(tabId);
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId },
      func: async () => {
        const { dom, fill, fields } = globalThis.JTF;
        const field = dom.collect(document).find((f) => f.kind === 'radio');
        const target = field.members[0];
        const v = fields.val('Yes');
        target.disabled = true;
        const opts = { history: [] };
        const r = await fill.apply(field, v, opts);
        const first = target.checked;
        target.checked = false;
        const check = await fill.repair(field, v, { targets: [target] }, opts);
        return [r.status, first, !!check.ok, target.checked];
      },
    });
    return res.result;
  }, id);
  assert.deepEqual(state, ['nomatch', false, false, false]);
});
