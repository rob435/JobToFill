// End-to-end: everything a page can ask with and everything it can hide (tests/fixtures/controls.html): sealed web
// components are filled like any box, what is hidden is on the page map with what shows it and is never filled before it
// does, honeypots are never filled, and the site's own controls (its search, its cookie settings) are left alone.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, launch, value } from './harness.mjs';

let h;
before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
});
after(() => h.close());

const mapOf = async (page, extra) => {
  const r = await h.handler('jtf:pagemap', page, extra);
  assert.equal(r.error, undefined, r.error);
  return r;
};
const about = (map, x) => {
  const by = x.by && (map.fields.find((f) => f.ref === x.by.ref) || {}).question;
  return [x.as, x.how || x.why, by || (x.by && x.by.text), x.by && x.by.answer].filter(Boolean).join(' · ');
};

test('every control is on the map: the fields, what waits to be shown and what shows it, the traps, the site’s own', async () => {
  const page = await h.open('controls.html');
  const { map, text } = await mapOf(page);
  assert.deepEqual(
    map.fields.map((f) => f.question),
    [
      'First name',
      'Email',
      'LinkedIn profile',
      'GitHub profile',
      'Do you need a visa to work in the UK?',
      'Notice period',
      'Have you worked in trading before?',
      'CV text',
    ],
    'the boxes sealed in closed shadow roots are fields too',
  );
  assert.deepEqual(
    map.others.map((x) => [x.question || x.name, about(map, x)]),
    [
      ['Search jobs', 'own · search'],
      ['Dark mode', 'own · theme'],
      ['How keen are you on markets?', 'left'],
      ['Which visa do you hold?', 'hidden · answer · Do you need a visa to work in the UK? · Yes'],
      ['When does it end?', 'hidden · answer · Do you need a visa to work in the UK? · Yes'],
      ['Your notice period', 'hidden · answer · Notice period · Something else'],
      ['If yes, please give details', 'hidden · answer · Have you worked in trading before? · Yes'],
      ['Previous street', 'hidden · section · Previous addresses'],
      ['Referee’s name', 'hidden · section · References'],
      ['You may contact them now', 'hidden · section · References'],
      ['CV address', 'hidden · tab · Link to your CV'],
      ['Why Halden Partners?', 'hidden · step'],
      ['Internal reference', 'hidden'],
      ['Your friend’s email', 'hidden · dialog'],
      ['Best time to call', 'left'],
      ['How sure are you?', 'left'],
      ['Risk appetite', 'left'],
      ['Staff number', 'locked · disabled'],
      ['Link to this job', 'locked · readonly'],
      ['Coupon', 'locked · inert'],
      ['Website', 'decoy'],
      ['Phone', 'decoy'],
      ['City', 'decoy'],
      ['Last name', 'decoy'],
      ['hp_7f2b', 'decoy'],
      ['Don’t fill this out if you’re human', 'decoy'],
      ['Comments', 'decoy'],
      ['Contact me by fax only', 'decoy'],
      ['Strictly necessary', 'own · cookies'],
      ['Marketing', 'own · cookies'],
    ],
  );
  assert.equal(
    map.tally,
    '38 controls: 8 fields, 4 hidden until you answer something, 1 under another tab, 3 in a closed section, ' +
      '1 on another step, 1 in a closed dialog, 1 hidden (the page doesn’t say what shows it), 8 decoys, ' +
      '1 the page’s own search, 2 the page’s own cookie settings, 1 the page’s own theme switch, ' +
      '3 greyed out or read-only, 4 only you can fill',
  );
  // The same in the text: those in sight where they are, the rest apart, and what an answer shows on its field's line.
  assert.match(text, /^CONTROLS 38: 8 fields, .*; 2 values the page keeps for itself \(authenticity_token, job_id\)$/m);
  assert.match(text, /visa to work in the UK\?" \[Yes \| No\] none chosen shows 2 more on "Yes"/);
  const lines = text.split('\n');
  const at = (part) => lines.findIndex((l) => l.includes(part));
  assert.ok(at('"Best time to call" (only you can fill it)') < at('Submit application'), 'in its place in the form');
  assert.ok(at('HIDDEN 11') > at('Submit application'));
  assert.match(text, /^ {2}x\d+ text "Which visa do you hold\?" \(hidden until f5 is "Yes"\)$/m);
  assert.match(text, /^ {2}x\d+ text "Website" \(decoy: there to catch robots, never filled\)$/m);
  assert.ok(!text.includes('secret-token-123'), 'what a hidden value holds is never read');
});

test('a fill reaches the sealed boxes, and touches nothing hidden, no trap and none of the site’s own', async () => {
  const page = await h.open('controls.html?fill');
  await h.fill(page);
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await page.evaluate(() => window.__sealed), PROFILE.links.github, 'typed as the component hears it');
  const { map } = await mapOf(page);
  for (const q of ['LinkedIn profile', 'GitHub profile'])
    assert.equal(map.fields.find((f) => f.question === q).fill?.status, 'filled', q);
  const left = await page.evaluate(() =>
    [...document.querySelectorAll('input, textarea')]
      .filter(
        (el) => !/^(hidden|range|radio)$/.test(el.type) && !['first', 'email', 'job-link', 'ck-need'].includes(el.id),
      )
      .filter((el) => (el.type === 'checkbox' ? el.checked : el.value))
      .map((el) => el.id),
  );
  assert.deepEqual(left, [], 'nothing else on the page changed');
});

test('answering what hides them makes the follow-ups fields', async () => {
  const page = await h.open('controls.html?answer');
  const before = (await mapOf(page)).map;
  assert.deepEqual(before.fields.find((f) => /visa/.test(f.question)).reveals, [{ answer: 'Yes', count: 2 }]);
  await page.click('#visa-yes');
  const { map } = await mapOf(page);
  assert.ok(map.fields.some((f) => f.question === 'Which visa do you hold?'));
  assert.ok(!map.others.some((x) => x.question === 'Which visa do you hold?'));
  assert.equal(map.fields.find((f) => /need a visa/.test(f.question)).reveals, undefined, 'nothing waits on it now');
  assert.match(map.tally, /^38 controls: 10 fields, 2 hidden until you answer something/);
});

test('a line of a hidden control says what would show it, in the viewer too', async () => {
  const page = await h.open('controls.html?viewer');
  const viewer = await h.newPage();
  await viewer.goto(h.extUrl(`map/map.html?tab=${await h.tabId(page)}`));
  await viewer.waitForSelector('#outline .line.field');
  assert.match(
    await viewer.$eval('#tally', (el) => el.textContent),
    /^38 controls: 8 fields, 4 hidden until you answer/,
  );
  const line = await viewer.evaluateHandle(() =>
    [...document.querySelectorAll('.line.other .go')].find((b) => b.textContent.includes('Which visa do you hold?')),
  );
  assert.equal(await line.evaluate((b) => b.querySelector('.ref').className), 'ref other');
  await line.evaluate((b) => b.click());
  await viewer.waitForFunction(() => /nothing of it shows/.test(document.querySelector('#status').textContent));
  assert.match(await viewer.$eval('#status', (el) => el.textContent), /it opens once f5 is “Yes”\.$/);
  await viewer.close();
});

test('rich-text editors asked by a hidden box’s label, in the page or in a frame of their own', async () => {
  const page = await h.open('editor-frames.html');
  const { map, text } = await mapOf(page);
  assert.deepEqual(
    map.fields.map((f) => [f.frame, f.kind, f.question, f.required]),
    [
      [0, 'text', 'First name', false],
      [0, 'textarea', 'Tell us about a project you are proud of', false],
      [1, 'textarea', 'Cover letter', true],
      [2, 'textarea', 'Why do you want to work at Marlow Trust?', false],
      [3, 'textarea', 'What do you do outside work?', false],
      [4, 'textarea', 'Anything else we should know?', false],
    ],
    'TinyMCE 6 (required, as its textarea is), CKEditor 4, TinyMCE 4, one in designMode; CKEditor 5 in the page',
  );
  assert.equal(map.tally, '6 controls: 6 fields', 'the hidden boxes are the editors’ own');
  assert.match(text, /i1 frame "Rich Text Area" .* → FRAME 1$/m, 'four frames at one address, each in its place');
  assert.match(text, /^FRAME 4 .* \(under i4\)$/m);

  await h.fill(page);
  // What each editor heard and copied to the box its form sends.
  assert.equal(await value(page, '#cover'), PROFILE.coverLetter);
  assert.equal(await value(page, '#editor1'), 'I love engines.');
  assert.equal(await value(page, '#hobbies'), '');
  assert.equal(await page.evaluate(() => window.submitted || 0), 0);
  const filled = (await mapOf(page)).map.fields.filter((f) => f.hasValue).map((f) => f.question);
  assert.deepEqual(filled, ['First name', 'Cover letter', 'Why do you want to work at Marlow Trust?']);
});

test('a frame with nothing to see from outside is still filled: sealed boxes, an editor in designMode', async () => {
  const page = await h.open('sealed-frame.html');
  await h.fill(page);
  const frame = page.frames().find((f) => f.url().endsWith('?form'));
  assert.deepEqual(await frame.evaluate(() => window.answers), { first_name: 'Ada', email: 'ada@example.com' });

  const old = await h.open('editor-frames.html?old');
  await old.$eval('label[for=old]', (l) => (l.textContent = 'Why do you want to work here?'));
  await h.fill(old);
  assert.equal(await value(old, '#old'), 'I love engines.');
});

test('a box’s question and its required star, wherever the form keeps them', async () => {
  const page = await h.open('label-sources.html');
  const { map } = await mapOf(page);
  assert.deepEqual(
    map.fields.map((f) => f.question + (f.required ? '*' : '')),
    [
      'Current employer',
      'Language',
      'Level',
      'Language',
      'Level',
      'Referee’s name',
      'Referee’s phone',
      'Postcode',
      'City',
      'Middle name',
      'Nickname',
      'Notice period: weeks',
      'Home university',
      'LinkedIn',
      'Salary expectation*',
      'Earliest start date*',
      'Your website',
      '',
      'Phone',
    ],
  );
});
