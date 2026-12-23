// What went in stays in (content/keep.js), without a page: which emptied boxes are put back, how often, and which are
// the person's or another page's. The fields are stand-ins: { el, value, asks }.
const { afterEach, beforeEach, mock, test } = require('node:test');
const assert = require('node:assert/strict');
const { create, LOOK, AFTER_FILL, AFTER_UPLOAD, RETRY, TO_ANSWER } = require('../../extension/content/keep.js');

/**
 * A form of boxes by name, just filled, and a keeper over it. `yours` says why a box is the person's, by name; `typed`
 * what they have put in one since.
 */
function form(names) {
  const page = {
    boxes: names.map((asks) => ({ el: { isConnected: true, asks }, value: 'in' })),
    yours: {},
    typed: {},
    refuses: new Set(),
    typing: false,
    now: 1000,
    put: [],
    left: [],
    anew: [],
    place: '/apply',
    scans: 0,
    dirty: true,
    disabled: new Set(),
    named: (asks) => page.boxes.find((b) => b.el.asks === asks),
    /** Draw a box again: the old one goes, one that asks the same comes, empty. */
    redraw(asks, value = '') {
      const i = page.boxes.findIndex((b) => b.el.asks === asks);
      page.boxes[i].el.isConnected = false;
      page.boxes[i] = { el: { isConnected: true, asks }, value };
      page.dirty = true;
    },
  };
  const keeper = create({
    scan: () => (page.scans++, { fields: page.boxes, results: page.boxes.map(() => null) }),
    holds: (f) => !!f.value,
    open: (f) => !page.disabled.has(f.el.asks),
    shown: (f) => !page.gone,
    yours: (e) => page.yours[e.label] || '',
    typed: (e) => (page.typed[e.label] && page.typed[e.label] !== e.v ? { ...e, v: page.typed[e.label] } : null),
    typing: () => page.typing,
    place: () => page.place,
    now: () => page.now,
    busy: () => false,
    turn: (fn) => fn(),
    quiet: () => Promise.resolve(),
    moved: () => {
      const was = page.dirty;
      page.dirty = false;
      return was;
    },
    rest: () => {},
    put: async (e) => {
      page.put.push(e.label);
      if (page.refuses.has(e.label)) return false;
      e.field.value = e.v;
      return true;
    },
    anew: (e) => page.anew.push(`${e.label}: ${e.field.value}`),
    left: (list) => page.left.push(...list.map((e) => `${e.label}: ${e.given}`)),
  });
  keeper.note(
    page.boxes.map((b) => {
      const { asks } = b.el;
      return { field: b, v: 'in', label: asks, is: (f) => f.el.asks === asks };
    }),
  );
  keeper.watch(false);
  return { page, keeper };
}

/** Let the clock run, a look at a time. */
async function pass(page, ms) {
  for (let t = 0; t < ms; t += LOOK) {
    page.now += LOOK;
    mock.timers.tick(LOOK);
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

test('a box the page emptied goes back in, one it drew again too, and one holding another value is left', async () => {
  const { page, keeper } = form(['First name', 'School email', 'Phone', 'City']);
  page.named('First name').value = '';
  page.redraw('School email');
  page.named('Phone').value = '020 7946 0000';
  assert.equal(await keeper.restore(), 2);
  assert.deepEqual(page.put.sort(), ['First name', 'School email']);
  assert.equal(page.named('School email').value, 'in');
  assert.equal(page.named('Phone').value, '020 7946 0000');
  assert.equal(await keeper.restore(), 0, 'and nothing is written twice');
});

test('a box the page empties for a third time is given up, once', async () => {
  const { page, keeper } = form(['School email', 'City']);
  for (let i = 0; i < 4; i++) {
    page.redraw('School email');
    await keeper.restore();
  }
  assert.deepEqual(page.put, ['School email', 'School email'], 'put back twice at most');
  assert.deepEqual(page.left, ['School email: emptied']);
  assert.equal(keeper.lost(page.named('School email').el), 'emptied');
  page.named('School email').value = 'typed by hand';
  assert.equal(keeper.lost(page.named('School email').el), '');
});

test('a box drawn again under another name (Brevan Howard’s “Given Name(s)”) is the fill’s while its answer is in it', async () => {
  const { page, keeper } = form(['First Name', 'City', 'Email']);
  const other = { field: page.named('First Name'), v: 'in', label: 'First Name', asks: 'First Name' };
  other.is = (f) => f.el.asks === other.asks;
  other.renamed = (f) => f.el.asks === 'Given Name(s)' && f.value === 'in';
  other.reword = (f) => (other.asks = f.el.asks);
  keeper.note([other]);
  other.field.el.isConnected = false;
  page.boxes[0] = { el: { isConnected: true, asks: 'Given Name(s)' }, value: '' };
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual([page.anew, page.put], [[], []], 'empty: another box, for all that is known');
  page.boxes[0].value = 'in';
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual([page.anew, page.put], [['First Name: in'], []]);
  // Its own now: emptied later, it is put back.
  page.boxes[0].value = '';
  assert.equal(await keeper.restore(), 1);
  assert.equal(page.boxes[0].value, 'in');
});

test('a box the page draws again with its answer in it is still the fill’s, and that is told once', async () => {
  const { page, keeper } = form(['Given Name', 'City']);
  page.redraw('Given Name');
  page.named('Given Name').value = 'in';
  assert.equal(await keeper.restore(), 0);
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual([page.anew, page.put], [['Given Name: in'], []]);
});

test('what the person emptied is theirs; the box they are in waits for them, and so does what they answer again', async () => {
  const { page, keeper } = form(['City', 'Last name', 'State', 'Email']);
  Object.assign(page.yours, { City: 'theirs', 'Last name': 'in it', State: 'swept' });
  for (const b of page.boxes) b.value = '';
  assert.equal(await keeper.restore(), 1);
  assert.deepEqual(page.put, ['Email']);
  assert.equal(keeper.has(page.named('City').el), false, 'one they emptied is no longer a fill’s');
  assert.deepEqual(page.left, [], 'nothing is said of what they may be about to answer');
  // They leave the box as it was, and never come back to the list their choice emptied.
  page.yours['Last name'] = '';
  page.now += TO_ANSWER;
  assert.equal(await keeper.restore(), 1);
  assert.deepEqual(page.put, ['Email', 'Last name']);
  assert.deepEqual(page.left, ['State: swept']);
  assert.equal(keeper.lost(page.named('State').el), 'swept');
});

test('what the person typed over a fill’s answer is what goes back in', async () => {
  const { page, keeper } = form(['City', 'Email', 'Phone']);
  page.typed.City = 'Oakland';
  // Seen while it stood there, and typed so soon before the page emptied it that it never was.
  await keeper.restore();
  page.typed.Email = 'ada@work.example';
  for (const b of page.boxes) b.value = '';
  assert.equal(await keeper.restore(), 3);
  assert.deepEqual(
    page.boxes.map((b) => b.value),
    ['Oakland', 'ada@work.example', 'in'],
  );
});

test('a box that asks something else now is let go, though it is the same box', async () => {
  // A step whose questions are asked in the boxes of the step before it (React, keyed by position).
  const { page, keeper } = form(['First name', 'Last name', 'Email', 'Phone']);
  const next = ['Referral code', 'Line manager', 'Second email', 'Phone'];
  page.boxes.forEach((b, i) => Object.assign(b, { value: '' }) && (b.el.asks = next[i]));
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual([page.put, page.left], [[], []], 'nor the one that asks the same: this is another form');
  assert.equal(keeper.boxes().length, 0);
  // One question changed among many: the rest of the form is still the one that was filled.
  const one = form(['First name', 'Last name', 'Email', 'Phone']);
  one.page.named('Phone').el.asks = 'Phone of a referee';
  for (const b of one.page.boxes) b.value = '';
  assert.equal(await one.keeper.restore(), 3);
  assert.equal(one.page.named('Phone of a referee').value, '');
});

test('another page’s boxes are not filled, though one asks the same', async () => {
  const { page, keeper } = form(['First name', 'Last name', 'Email', 'Phone']);
  // The next step: a referee's email, and nothing else the step before had.
  for (const b of page.boxes) b.el.isConnected = false;
  page.boxes = [{ el: { isConnected: true, asks: 'Email' }, value: '' }];
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual(page.put, []);
  // A fill of that step forgets the one before.
  keeper.renew();
  assert.equal(keeper.has(page.boxes[0].el), false);
  // The same boxes at another address (the next applicant's form) are another form's too.
  const other = form(['First name', 'Email']);
  other.page.place = '/apply/2';
  other.page.redraw('Email');
  other.page.named('First name').value = '';
  assert.equal(await other.keeper.restore(), 0);
  // But not an application that saved itself under an address of its own, its boxes full.
  const saved = form(['First name', 'Email']);
  saved.page.place = '/apply/draft-8';
  await saved.keeper.restore();
  saved.page.named('Email').value = '';
  assert.equal(await saved.keeper.restore(), 1);
});

test('two boxes that now ask the same are neither’s', async () => {
  const { page, keeper } = form(['Email', 'City', 'Phone']);
  page.redraw('Email');
  page.boxes.push({ el: { isConnected: true, asks: 'Email' }, value: '' });
  assert.equal(await keeper.restore(), 0);
});

test('a box the page has switched off while it reads the CV waits, and costs none of its goes', async () => {
  const { page, keeper } = form(['Email', 'City']);
  page.disabled.add('Email');
  page.named('Email').value = '';
  assert.equal(await keeper.restore(), 0);
  page.disabled.delete('Email');
  assert.equal(await keeper.restore(), 1);
});

test('an answer that can’t be put back is tried again before it is given up', async () => {
  const { page, keeper } = form(['Country', 'State']);
  page.refuses.add('State');
  for (const b of page.boxes) b.value = '';
  assert.equal(await keeper.restore(), 1);
  assert.equal(await keeper.restore(), 0, 'not at once');
  assert.deepEqual([page.put, page.left], [['Country', 'State'], []]);
  // Its options have come since.
  page.refuses.delete('State');
  page.now += RETRY;
  assert.equal(await keeper.restore(), 1);
  page.refuses.add('State');
  page.named('State').value = '';
  assert.equal(await keeper.restore(), 0);
  assert.deepEqual(page.left, ['State: emptied']);
  // One that never goes in is said for what it is.
  const never = form(['Country', 'State']);
  never.page.refuses.add('State');
  never.page.named('State').value = '';
  await never.keeper.restore();
  never.page.now += RETRY;
  await never.keeper.restore();
  assert.deepEqual(never.page.left, ['State: lost']);
});

test('the boxes are looked at for a while after a fill, longer after an upload, and not once the form is sent', async () => {
  const { page, keeper } = form(['Email', 'City']);
  await pass(page, AFTER_FILL / 2);
  page.named('Email').value = '';
  await pass(page, LOOK * 2);
  assert.equal(page.named('Email').value, 'in');
  await pass(page, AFTER_FILL);
  page.named('Email').value = '';
  await pass(page, AFTER_FILL);
  assert.equal(page.named('Email').value, '', 'the look ended');
  // A later fill keeps to what was still in when it began: this one may have been taken out on purpose.
  keeper.renew();
  assert.equal(keeper.has(page.named('Email').el), false);
  // An upload: the page may take half a minute to read it.
  keeper.watch(true);
  await pass(page, 30000);
  page.named('City').value = '';
  await pass(page, LOOK * 2);
  assert.equal(page.named('City').value, 'in');
  keeper.rest();
  const scans = page.scans;
  page.named('City').value = '';
  await pass(page, AFTER_UPLOAD);
  assert.equal(page.named('City').value, '', 'sent: what the page empties now is no loss');
  assert.deepEqual([page.scans, page.left], [scans, []]);
});

test('nothing is read again while every box holds its answer', async () => {
  const { page, keeper } = form(['Email', 'City']);
  keeper.watch(true);
  await pass(page, AFTER_UPLOAD);
  assert.equal(page.scans, 0);
});

test('while they type, everything waits, however long that is', async () => {
  const { page } = form(['Email', 'City']);
  page.typing = true;
  await pass(page, LOOK * 2);
  page.named('Email').value = '';
  await pass(page, AFTER_FILL * 3);
  assert.deepEqual([page.put, page.left], [[], []]);
  page.typing = false;
  await pass(page, LOOK * 2);
  assert.deepEqual(page.put, ['Email']);
});

test('a watch that ends says what is still empty, and why', async () => {
  const { page, keeper } = form(['Email', 'City', 'State', 'Phone', 'Notes']);
  Object.assign(page.yours, { City: 'in it', State: 'swept', Phone: 'theirs' });
  await pass(page, AFTER_FILL - LOOK * 3);
  page.disabled.add('Email');
  for (const b of page.boxes.slice(0, 4)) b.value = '';
  await pass(page, LOOK * 6);
  assert.deepEqual(page.left.sort(), ['City: lost', 'Email: lost', 'State: swept']);
  assert.equal(keeper.has(page.named('Phone').el), false);
  // A step the page put away empties its boxes too: it doesn't ask them any more.
  const step = form(['Email', 'City', 'State']);
  step.page.disabled.add('Email');
  step.page.named('Email').value = '';
  step.page.gone = true;
  await pass(step.page, AFTER_FILL + LOOK * 2);
  assert.deepEqual(step.page.left, []);
});
