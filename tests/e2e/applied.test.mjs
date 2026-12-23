// End-to-end: what the application log learns from the page. An application filled is "Filled" until the person presses
// the button that sends it and the page says it went; the same words anywhere else change nothing. On an employer's own
// site (tests/fixtures/sent/apply.html, both browsers), and on Lever's and Greenhouse's own addresses, their pages as
// they are served (Chromium, which can answer for them).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { frameWith, isFirefox, launch, PROFILE, until } from './harness.mjs';

let h;
const DAY = 86400000;
const UUID = '0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11';
const OTHER = '7c1b2d3e-1111-4222-8333-444455556666';
const fixture = (name) => fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const chromium = { skip: isFirefox && 'needs Chromium’s request routing' };

before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
  await h.setSettings({ aiAnswers: false, scanEnabled: false });
});
after(() => h && h.close());
beforeEach(() => h.bg(() => globalThis.JTF.store.clearHistory()));

const history = () => h.bg(() => globalThis.JTF.store.getHistory());
const stages = async () => (await history()).map((a) => [a.role, a.stage]);
/** The log once it says this, or as it is after the wait. */
async function settled(want, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let got = await stages();
  while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    got = await stages();
  }
  return got;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Which of the log's entries say that you pressed what sends them, once they say this or as they are after the wait. */
async function pressedOnes(want, timeout = 4000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const got = (await history()).map((a) => !!a.pressed);
    if (JSON.stringify(got) === JSON.stringify(want) || Date.now() > deadline) return got;
    await wait(100);
  }
}

/** Fill the page of a tab and wait for its entry in the log. */
async function filled(page, n = 1) {
  const result = await h.fill(page);
  assert.ok(result.filled >= 4, `filled ${result.filled}`);
  await until(h.bg, async (min) => (await globalThis.JTF.store.getHistory()).length >= min, n);
  // (The tab's record, and what hears the press in its page, come a moment after the entry: appliedTabs.note.)
  const watched = async (tabId) => {
    const { api, store } = globalThis.JTF;
    const key = `sent:${tabId}`;
    const rec = (await api.storage.session.get(key))[key];
    const [last] = await store.getHistory();
    if (!rec || !rec.apps.some((a) => a.id === last.id)) return false;
    const target = { tabId, allFrames: true };
    const at = await api.scripting.executeScript({ target, func: () => !!globalThis.__jtfApplied });
    return at.every((r) => r.result);
  };
  await until(h.bg, watched, await h.tabId(page));
  return result;
}

test('sent: "Filled" until the person submits and the page says so, then "Applied", with the day and its words', async () => {
  const page = await h.open('sent/apply.html?then=swap');
  await filled(page);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  // Saving a draft is not sending it, nor is the posting's own "Once your application has been submitted…".
  await page.click('#save');
  await wait(1200);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await page.click('button[type="submit"]');
  assert.deepEqual(await settled([['Graduate Software Engineer', 'applied']]), [
    ['Graduate Software Engineer', 'applied'],
  ]);
  const [a] = await history();
  assert.deepEqual([a.events.length, a.events[0].kind], [1, 'sent']);
  assert.equal(a.events[0].quote, 'Your application has been submitted.');
  assert.ok(Math.abs(a.events[0].at - Date.now()) < 60000);
  await page.close();
});

test('sent: turned down by the form, and later words on other pages, never count', async () => {
  const page = await h.open('sent/apply.html?then=nothing');
  await filled(page);
  await page.click('button[type="submit"]');
  await wait(1500);
  assert.equal((await history())[0].pressed, undefined, 'the form said no: there is nothing to ask');
  for (const near of ['near-posting', 'near-privacy', 'near-list', 'near-form']) {
    await page.goto(h.url(`sent/${near}.html`));
    await wait(700);
  }
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await page.close();
});

test('sent: a confirmation with nothing pressed, or in another tab, is not this application’s', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.goto(h.url('sent/workable.html'));
  const other = await h.open('sent/workable.html');
  await wait(1200);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await other.close();
  // The page is read on the application's own site only, never on what else is opened in its tab.
  const reads = async () =>
    h.bg(
      async (tabId) =>
        (
          await globalThis.JTF.api.scripting.executeScript({
            target: { tabId },
            func: () => !!globalThis.__jtfApplied,
          })
        )[0].result,
      await h.tabId(page),
    );
  assert.equal(await reads(), true);
  await page.goto(h.url('sent/workable.html', '127.0.0.1'));
  await wait(700);
  assert.equal(await reads(), false);
  await page.close();
});

test('sent: the next page says it, or the same page seconds later in a shadow root', async () => {
  const page = await h.open('sent/apply.html?then=page&to=successfactors.html');
  await filled(page);
  await page.click('button[type="submit"]');
  assert.deepEqual(await settled([['Graduate Software Engineer', 'applied']]), [
    ['Graduate Software Engineer', 'applied'],
  ]);
  await page.goto(h.url('sent/apply.html?then=slow&role=Data+Scientist&job=20202'));
  await filled(page, 2);
  await page.click('button[type="submit"]');
  const both = [
    ['Data Scientist', 'applied'],
    ['Graduate Software Engineer', 'applied'],
  ];
  assert.deepEqual(await settled(both), both);
  await page.close();
});

test('sent: the next page asks for a code, shows a last look or failed: it stays filled', async () => {
  const page = await h.open('sent/apply.html');
  for (const [i, say] of ['code', 'look', 'failed'].entries()) {
    await page.goto(h.url(`sent/apply.html?then=page&to=not-yet.html?say=${say}&role=Role+${say}&job=3030${i}`));
    await filled(page, i + 1);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => /not-yet/.test(location.pathname));
    await wait(1800);
    assert.deepEqual((await stages())[0], [`Role ${say}`, 'filled']);
    assert.equal((await history())[0].pressed, undefined, `${say}: that press sent nothing`);
  }
  await page.close();
});

test('pressed: a tab closed at once, or thanks in words no rule knows: the press itself is on the entry', async () => {
  const page = await h.open('sent/apply.html?then=swap');
  await filled(page);
  await page.click('button[type="submit"]');
  await page.close();
  assert.deepEqual(await pressedOnes([true]), [true]);
  const [a] = await history();
  assert.deepEqual([a.stage, a.pressed.host], ['filled', 'localhost']);
  assert.ok(Math.abs(a.pressed.at - Date.now()) < 60000);

  const other = await h.open('sent/apply.html?role=Data+Scientist&job=20202');
  await filled(other, 2);
  await other.evaluate(() => {
    document.getElementById('application').addEventListener(
      'submit',
      (e) => {
        e.stopImmediatePropagation();
        e.preventDefault();
        document.getElementById('main').innerHTML = '<h1>All done, Ada!</h1><p>We’ve got everything we need.</p>';
      },
      true,
    );
  });
  await other.click('button[type="submit"]');
  await wait(1500);
  assert.deepEqual(await pressedOnes([true, true]), [true, true]);
  assert.deepEqual(
    (await history()).map((x) => x.stage),
    ['filled', 'filled'],
  );
  await other.close();
});

test('pressed: what the browser holds back, or the page turns down, is no press; filled again, it starts over', async () => {
  const page = await h.open('sent/apply.html?then=nothing');
  await filled(page);
  await page.evaluate(() => {
    const box = document.querySelector('[name="linkedin"]');
    box.value = '';
    box.required = true;
  });
  await page.click('button[type="submit"]');
  await wait(1000);
  assert.deepEqual(await pressedOnes([false]), [false], 'a required box is empty');
  // Nor is a newsletter's under the form, or a sign-in's.
  await page.evaluate(() => {
    document
      .getElementById('main')
      .insertAdjacentHTML(
        'beforeend',
        '<form id="news"><label>Name <input name="who"></label><label>Email <input type="email"></label><button type="button" id="sign">Submit</button></form>',
      );
  });
  await page.click('#sign');
  await wait(600);
  assert.deepEqual(await pressedOnes([false]), [false], 'a newsletter');
  // An account's, in however many boxes: its "Submit" makes the account, its "Set password" changes one.
  await page.evaluate(() => {
    const box = (label, type) => `<label>${label} <input type="${type}" value="ada@example.com"></label>`;
    const boxes = box('Name', 'text') + box('Email', 'email') + box('Password', 'password') + box('Again', 'password');
    document
      .getElementById('main')
      .insertAdjacentHTML(
        'beforeend',
        `<form id="join">${boxes}<button id="join-it">Submit</button><button id="set-it">Set password</button></form>`,
      );
    document.getElementById('join').addEventListener('submit', (e) => e.preventDefault());
  });
  // Nor is a job search's, back on the site's list of them: its "Apply" is of the filters.
  await page.evaluate(() => {
    const place = (name) => `<label><input type="checkbox"> ${name}</label>`;
    document
      .getElementById('main')
      .insertAdjacentHTML(
        'beforeend',
        `<div class="job-filters">${['London', 'Leeds', 'Bath'].map(place).join('')}<button id="filter-it">Apply</button></div>`,
      );
  });
  // Nor is the posting's own over the form, as Greenhouse has it by the job's title, nor a link to the form.
  await page.evaluate(() => {
    const top = '<button type="button" id="top-it">Apply</button><a href="#application" id="link-it">Apply now</a>';
    document.getElementById('main').insertAdjacentHTML('afterbegin', top);
  });
  for (const id of ['#join-it', '#set-it', '#filter-it', '#top-it', '#link-it']) {
    await page.click(id);
    await wait(600);
    assert.deepEqual(await pressedOnes([false]), [false], id);
  }
  await page.evaluate(() => (document.querySelector('[name="linkedin"]').value = 'https://www.linkedin.com/in/ada'));
  await page.click('button[type="submit"]');
  await wait(1500);
  assert.deepEqual(await pressedOnes([false]), [false], 'the form says that there is a problem');
  // Pressed again with that still on the page, and nothing put right.
  await page.click('button[type="submit"]');
  assert.deepEqual(await pressedOnes([true]), [true]);
  assert.deepEqual(await pressedOnes([false], 8000), [false], 'as wrong as before it, five seconds on');
  await page.goto(h.url('sent/apply.html?then=swap'));
  await filled(page);
  await page.click('button[type="submit"]');
  await settled([['Graduate Software Engineer', 'applied']]);
  const [a, ...rest] = await history();
  assert.deepEqual([rest.length, a.stage, a.pressed], [0, 'applied', undefined]);
  await page.close();
});

test('pressed: filled today, and sent tomorrow from another tab on its last step', chromium, async () => {
  const site = 'https://acme.wd3.myworkdayjobs.com/en-US/Careers';
  const form = `${site}/job/London/Summer-Analyst_R205154/apply/applyManually`;
  const done = `${site}/jobTasks/completed/application`;
  const steps = fixture('workday-steps.html');
  // Its own confirmation the first time, and then a last page that says nothing known.
  const ends = (to) => steps.replace('state.submitted = true;', `state.submitted = true; location.href = '${to}';`);
  let body = ends(done);
  await h.context.route('https://acme.wd3.myworkdayjobs.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        route.request().url() === done
          ? '<h2>Thanks!</h2>'
          : /\/end$/.test(route.request().url())
            ? '<h1>Bye</h1>'
            : body,
    }),
  );
  const day = async () => {
    const page = await h.context.newPage();
    await page.goto(form);
    await filled(page);
    await page.close();
  };
  await day();
  const again = await h.context.newPage();
  await again.goto(`${form}?start=4`);
  // Nothing is said of it: it is watched, as the tab that filled it was.
  await until(h.bg, async () =>
    Object.keys(await globalThis.JTF.api.storage.session.get(null)).some((k) => /^sent:/.test(k)),
  );
  await wait(300);
  assert.equal(await again.locator('[data-jtf-ui]').count(), 0);
  await again.click('#filter');
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  assert.equal((await history()).length, 1);
  await again.close();

  await h.bg(() => globalThis.JTF.store.clearHistory());
  body = ends(`${site}/end`);
  await day();
  const third = await h.context.newPage();
  await third.goto(`${form}?start=4`);
  await h.fill(third); // Fill has nothing to do on Review, and is no fill of its own
  await third.click('#filter');
  assert.deepEqual(await pressedOnes([true]), [true]);
  assert.equal((await stages())[0][1], 'filled');
  await third.close();
  await h.context.unroute('https://acme.wd3.myworkdayjobs.com/**');
});

test('sent: said in a tab the press opened', chromium, async () => {
  const page = await h.open('sent/apply.html?then=nothing');
  await filled(page);
  await page.evaluate(() => {
    document.getElementById('application').addEventListener(
      'submit',
      (e) => {
        e.stopImmediatePropagation();
        e.preventDefault();
        window.open('workable.html', '_blank');
      },
      true,
    );
  });
  const opened = h.context.waitForEvent('page');
  await page.click('button[type="submit"]');
  const other = await opened;
  const end = [['Graduate Software Engineer', 'applied']];
  assert.deepEqual(await settled(end), end);
  await other.close();
  await page.close();
});

test(
  'sent: a second job at a portal whose forms share one address is its own, and is marked when it goes',
  chromium,
  async () => {
    const form = fixture('sent/apply.html');
    const posting = (role, n) =>
      `<title>${role} | HSBC</title><h1>${role}</h1><a id="apply" href="https://apply.careers.hsbc.example/">Apply</a><script>sessionStorage.role='${role}'</script>${n}`;
    const jobs = { 1373576757: 'Markets Off-Cycle Internship', 1373565757: 'Private Bank Graduate Programme' };
    await h.context.route('https://apply.careers.hsbc.example/**', (route) => {
      const n = (/\/(\d+)\/$/.exec(new URL(route.request().url()).pathname) || [])[1];
      const body = n
        ? posting(jobs[n], n)
        : form.replace('<script>', "<script>document.getElementById('role').textContent = sessionStorage.role;");
      route.fulfill({ contentType: 'text/html', body });
    });
    const page = await h.context.newPage();
    let n = 0;
    for (const [id, role] of Object.entries(jobs)) {
      await page.goto(`https://apply.careers.hsbc.example/emergingtalent/job/London-${role.replace(/ /g, '-')}/${id}/`);
      await page.click('#apply');
      await page.waitForSelector('#application');
      await filled(page, ++n);
      await page.click('button[type="submit"]');
      await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
    }
    assert.deepEqual(
      (await history()).map((a) => a.stage),
      ['applied', 'applied'],
    );
    await page.close();
  },
);

test('sent: Undo on another form in the tab leaves the application; with the log off, nothing is read or written', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.goto(h.url('sent/not-yet.html?say=enquiry'));
  await h.fill(page);
  const { undone } = await h.handler('jtf:undo', page);
  assert.ok(undone > 0);
  await wait(600);
  assert.deepEqual(
    (await history()).filter((a) => a.old),
    [],
  );

  // The page is being read for its word; switched off, it is let go of, and what it says is nobody's news.
  await page.goto(h.url('sent/apply.html?role=Data+Scientist&job=20202'));
  await filled(page, 1);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).some((a) => a.role === 'Data Scientist'));
  await h.setSettings({ logApplications: false });
  await wait(400);
  await page.click('button[type="submit"]');
  await wait(1500);
  assert.ok((await history()).every((a) => a.stage === 'filled'));
  assert.deepEqual(
    await h.bg(async () =>
      Object.keys(await globalThis.JTF.api.storage.session.get(null)).filter((k) => /^sent:/.test(k)),
    ),
    [],
  );
  await h.setSettings({ logApplications: true });
  await page.close();
});

test('sent: filled again is one entry, and taking a fill back puts it with the old attempts', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.reload();
  await h.fill(page);
  await wait(500);
  const [only, ...rest] = await history();
  assert.equal(rest.length, 0);
  // Refilled, it is more than this one fill's: Undo leaves it.
  await h.handler('jtf:undo', page);
  await wait(500);
  assert.equal((await history())[0].old, undefined);

  await page.goto(h.url('sent/apply.html?role=Data+Scientist&job=20202'));
  await filled(page, 2);
  await h.handler('jtf:undo', page);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).some((a) => a.old));
  const [undone, first] = await history();
  assert.deepEqual([undone.role, !!undone.old, first.id, !!first.old], ['Data Scientist', true, only.id, false]);
  // Filled again after all, it is back; and sent, it is an application.
  await h.fill(page);
  await until(h.bg, async () => !(await globalThis.JTF.store.getHistory()).some((a) => a.old));
  await page.click('button[type="submit"]');
  const end = [
    ['Data Scientist', 'applied'],
    ['Graduate Software Engineer', 'filled'],
  ];
  assert.deepEqual(await settled(end), end);
  await page.close();
});

test('sent: Lever’s own thanks page, and never another job’s', chromium, async () => {
  const form = fixture('lever.html').replace('</form>', '<button type="submit">Submit application</button></form>');
  await h.context.route('https://jobs.lever.co/**', (route) => {
    const thanks = /\/thanks$/.test(new URL(route.request().url()).pathname);
    // The form posts to its own address and is answered with the thanks page's.
    if (route.request().method() === 'POST')
      return route.fulfill({ status: 303, headers: { location: `/acme/${UUID}/thanks` } });
    return route.fulfill({ contentType: 'text/html', body: thanks ? fixture('sent/lever.html') : form });
  });
  const page = await h.context.newPage();
  await page.goto(`https://jobs.lever.co/acme/${UUID}/apply`);
  await filled(page);
  await page.goto(`https://jobs.lever.co/acme/${OTHER}/thanks`);
  await wait(1200);
  assert.equal((await history())[0].stage, 'filled', 'another job’s confirmation');
  await page.goto(`https://jobs.lever.co/acme/${UUID}/apply`);
  await h.fill(page);
  await page.evaluate(() => {
    document.querySelector('#application-form').action = location.pathname;
    document.querySelector('#application-form').noValidate = true;
  });
  await page.goto(`https://jobs.lever.co/acme/${UUID}/thanks`); // where its own submit goes
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  const [a, ...rest] = await history();
  assert.deepEqual([rest.length, a.events[0].quote], [0, 'Application submitted!']);
  await page.close();
});

test('sent: a Greenhouse board in an employer’s page confirms inside its frame', chromium, async () => {
  const board = 'https://job-boards.greenhouse.io/embed/job_app';
  await h.context.route('https://job-boards.greenhouse.io/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const done = pathname.endsWith('/confirmation');
    const form = fixture('greenhouse.html').replace(
      '</body>',
      `<button id="send" type="button">Submit application</button><script>document.getElementById('send').onclick = () => {
        location.href = '${board}/confirmation?for=acme&token=7012001';
      };</script></body>`,
    );
    route.fulfill({ contentType: 'text/html', body: done ? fixture('sent/greenhouse.html') : form });
  });
  await h.context.route('https://careers.acme-robots.example/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>Data Engineer at Acme Robots</title><h1>Data Engineer</h1><p>Once your application has been submitted, we will be in touch.</p>
        <iframe id="grnhse_iframe" width="800" height="900" src="${board}?for=acme&token=7012001"></iframe>`,
    }),
  );
  const page = await h.context.newPage();
  await page.goto('https://careers.acme-robots.example/jobs/data-engineer');
  const frame = await frameWith(page, 'greenhouse.io', '#send');
  await filled(page);
  assert.equal((await history())[0].stage, 'filled');
  await frame.focus('#send'); // by the keyboard: a press like any other
  await page.keyboard.press('Enter');
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  const [a] = await history();
  assert.deepEqual([a.events[0].from, a.host], ['job-boards.greenhouse.io', 'careers.acme-robots.example']);
  await page.close();
});

/** What the background reads of a page's own words about its job, how long that took, and nothing on the page changed. */
async function said(address) {
  const page = await h.newPage();
  await page.goto(address);
  await page.waitForFunction(() => /\S/.test(document.body.innerText));
  await wait(200);
  const id = await h.tabId(page);
  const ask = () =>
    h.bg(async (tab) => {
      const from = performance.now();
      const says = await globalThis.JTFBackground.pageSays(tab);
      return { ...says, took: performance.now() - from };
    }, id);
  const [cold, warm] = [await ask(), await ask()];
  assert.deepEqual({ ...warm, took: 0 }, { ...cold, took: 0 });
  assert.ok(cold.took < 2000, `answered in ${Math.round(cold.took)} ms`);
  await page.close();
  return cold;
}

test('what a page says of its job: applied for already, and when; closed; the advert’s words', async () => {
  const applied = 'workday-applied.html';
  const at = new Date(2026, 11, 3, 12).getTime();
  const apply = await said(h.url(`pages/${applied}`));
  assert.deepEqual([apply.before, apply.closed], [{ quote: "You've already applied for this job.", at: 0 }, null]);
  const posting = await said(h.url(`pages/${applied}?page=posting`));
  assert.deepEqual(posting.before, { quote: 'You applied for this job on December 3, 2026', at });
  assert.match(posting.text, /present it at the end/);
  // Their list of applications says it of each: not of a job this page is for.
  assert.equal((await said(h.url(`pages/${applied}?page=home`))).before, null);

  const closed = await said(h.url('vacancies/8360237-graduate-trading-analyst'));
  assert.deepEqual(closed.closed, { quote: 'This position is no longer active', how: 'words' });
  assert.deepEqual([closed.before, closed.past], [null, '2026-11-29']);
  assert.match(closed.text, /You can apply for one role at a time/);
  // Open: a closing day gone by is a doubt, no more, and what is out of sight says nothing.
  for (const as of ['hidden', 'maybe', 'form']) {
    const still = await said(h.url(`vacancies/8360237-graduate-trading-analyst?as=${as}`));
    assert.deepEqual([still.closed, still.before, still.past], [null, null, '2026-11-29'], as);
  }
  // What a person put in a form is no word of the advert's.
  const page = await h.open('sent/apply.html');
  await h.fill(page);
  const { text } = await h.bg((id) => globalThis.JTFBackground.pageSays(id), await h.tabId(page));
  assert.doesNotMatch(text, /Lovelace|ada@/i);
  await page.close();
});

test('what a page says: nothing, and no error, where it can’t be read or has gone', async () => {
  const nothing = { before: null, closed: null, past: '', text: '' };
  const says = (id) => h.bg((tab) => globalThis.JTFBackground.pageSays(tab), id);
  const own = await h.extPage('options/options.html');
  const its = await own.call(async () => (await globalThis.JTF.api.tabs.getCurrent()).id);
  assert.deepEqual(await says(its), nothing);
  await own.close();
  assert.deepEqual(await says(987654321), nothing);
  const blank = await h.open('sealed-frame.html');
  assert.equal((await says(await h.tabId(blank))).closed, null);
  await blank.close();
});

test(
  'what a page says: a closed job by its board’s own redirect or its missing page, one in a frame',
  chromium,
  async () => {
    const html = (body, title = 'Careers') =>
      `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
    const list = [1, 2, 3].map((n) => `<li><a href="/drweng/jobs/701200${n}">Trader ${n}</a></li>`).join('');
    const pages = {
      'job-boards.greenhouse.io': html(
        `<div>The job you are looking for is no longer open.</div><h1>Current openings at DRW</h1><ul>${list}</ul>`,
      ),
      'bpinternational.wd3.myworkdayjobs.com': fixture('pages/workday-applied.html').replace("|| 'apply'", "|| 'gone'"),
      'careers.example.com': html(
        '<h1>Open roles</h1><p>Read about the role and apply below.</p><iframe src="https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd" width="600" height="400"></iframe>',
      ),
      'jobs.lever.co': html(
        '<h2>Sorry, we couldn’t find anything here</h2><p>The job posting you’re looking for might have closed, or it has been removed. (404 error)</p>',
        'Not found – 404 error',
      ),
    };
    for (const [host, body] of Object.entries(pages))
      await h.context.route(`https://${host}/**`, (route) => route.fulfill({ contentType: 'text/html', body }));
    for (const [address, closed] of [
      [
        'https://job-boards.greenhouse.io/drweng?error=true',
        { quote: 'The job you are looking for is no longer open.', how: 'address' },
      ],
      [
        'https://bpinternational.wd3.myworkdayjobs.com/en-US/bpCareers/job/London/Trading-Intern_RQ116634',
        { quote: 'The page you are looking for doesn’t exist.', how: 'page' },
      ],
      ['https://careers.example.com/early-careers', { quote: 'Not found – 404 error', how: 'page' }],
    ])
      assert.deepEqual((await said(address)).closed, closed, address);
  },
);

test('housekeeping: an attempt never sent is put away on its day and kept there two months', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.close();
  // (A page on this machine is a try-out, the first to go: this one is an employer's.)
  await h.bg(() =>
    globalThis.JTF.store.updateHistory((list) => list.map((a) => ({ ...a, host: 'careers.acme.example' }))),
  );
  const run = (days) =>
    h.bg((ms) => globalThis.JTFBackground.tidyUp({ now: Date.now() + ms, force: true }), days * DAY);
  // (The clocks started before it: one from before the log could tell is kept until the person was asked.)
  await h.bg((ms) => globalThis.JTF.store.setTidy({ since: Date.now() - ms }), DAY);
  assert.equal((await run(13)).old, 0);
  assert.equal((await run(15)).old, 1);
  const [a] = await history();
  assert.ok(a.old.at > Date.now());
  assert.equal((await run(74)).removed, 0);
  assert.equal((await run(76)).removed, 1);
  assert.deepEqual(await history(), []);
  // A line of it stays, to know the job by; deleted by hand, nothing does.
  const past = () => h.bg(() => globalThis.JTF.store.getPast());
  const [line, ...more] = await past();
  assert.deepEqual([more.length, line.id, line.role, line.gone], [0, a.id, 'Graduate Software Engineer', true]);
  await h.bg(
    async ([entry, gone]) => {
      await globalThis.JTF.api.storage.local.set({ history: [entry], past: [gone] });
      await globalThis.JTFBackground.handlers['jtf:tracker-edit']({ action: 'delete-old', ids: [entry.id] });
    },
    [a, line],
  );
  assert.deepEqual([await history(), await past()], [[], []]);
  // And the alarm that runs it is set.
  assert.equal(await h.bg(async () => (await globalThis.JTF.api.alarms.get('jtf-tidy')).periodInMinutes), 1440);
});

test(
  'housekeeping: what is remembered of deleted applications is said in Settings, and forgotten there',
  chromium,
  async () => {
    const line = { id: 'a', url: 'https://acme.example.com/apply', company: 'Acme', role: 'Trader', gone: true };
    await h.bg((past) => globalThis.JTF.api.storage.local.set({ past }), [line]);
    const { page } = await h.extPage('options/options.html#history');
    const said = [];
    page.on('dialog', (d) => {
      said.push(d.message());
      return d.accept();
    });
    await page.waitForSelector('text=1 deleted application is remembered.');
    await page.click('text=Forget it');
    await page.waitForFunction(() => !/remembered\./.test(document.body.textContent));
    assert.deepEqual(await h.bg(() => globalThis.JTF.store.getPast()), []);
    // Clear log takes them too, with nothing else in it.
    await h.bg((past) => globalThis.JTF.api.storage.local.set({ past }), [line, { ...line, id: 'b' }]);
    await page.reload();
    await page.waitForSelector('text=2 deleted applications are remembered.');
    await page.click('text=Clear log');
    await page.waitForFunction(() => !/remembered\./.test(document.body.textContent));
    assert.deepEqual(await h.bg(() => globalThis.JTF.store.getPast()), []);
    assert.deepEqual(said, [
      'Forget the deleted application? If you open that job again, JobToFill won’t know you had filled it in.',
      'Clear the application log, old attempts included, and what is remembered of deleted applications?',
    ]);
    await page.close();
  },
);
