// What went in stays in (content/keep.js), without a page: which emptied boxes are put back, how often, and which are
// the person's or another page's. The fields are stand-ins: { el, value, asks }.
const { mock, test } = require('node:test');
const assert = require('node:assert/strict');
const { create, LOOK, AFTER_FILL, AFTER_UPLOAD } = require('../../extension/content/keep.js');

/** A form of boxes by name, and a keeper over it. `yours` says why a box is the person's, by name. */
function form(names) {
  const page = {
    boxes: names.map((asks) => ({ el: { isConnected: true, asks }, value: 'in' })),
    yours: {},
    refuses: new Set(),
    put: [],
    left: [],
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
    yours: (e) => page.yours[e.label] || '',
    place: () => page.place,
    now: () => 0,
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
    left: (list) => page.left.push(...list.map((e) => e.label)),
  });
  keeper.note(page.boxes.map((b) => ({ field: b, v: 'in', label: b.el.asks, is: (f) => f.el.asks === b.el.asks })));
  return { page, keeper };
}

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
  assert.deepEqual(page.left, ['School email']);
  assert.equal(keeper.lost(page.named('School email').el), true);
  page.named('School email').value = 'typed by hand';
  assert.equal(keeper.lost(page.named('School email').el), false);
});

test('what the person changed, went into or cleared is theirs', async () => {
  const { page, keeper } = form(['City', 'Last name', 'State', 'Email']);
  Object.assign(page.yours, { City: 'edited', 'Last name': 'in it', State: 'swept' });
  for (const b of page.boxes) b.value = '';
  assert.equal(await keeper.restore(), 1);
  assert.deepEqual(page.put, ['Email']);
  assert.equal(keeper.has(page.named('City').el), false, 'an edited box is no longer a fill’s');
  assert.equal(keeper.has(page.named('State').el), false);
  // One they are in isn't written over, but its answer went all the same: a check still says so.
  assert.equal(keeper.lost(page.named('Last name').el), true);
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
  assert.equal(await other.keeper.restore(), 0);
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

test('the boxes are looked at for a while after a fill, longer after an upload, and not once the form is sent', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const pass = async (ms) => {
      for (let t = 0; t < ms; t += LOOK) {
        mock.timers.tick(LOOK);
        for (let i = 0; i < 6; i++) await Promise.resolve();
      }
    };
    const { page, keeper } = form(['Email', 'City']);
    keeper.watch(false);
    await pass(AFTER_FILL / 2);
    page.named('Email').value = '';
    await pass(LOOK * 2);
    assert.equal(page.named('Email').value, 'in');
    await pass(AFTER_FILL);
    page.named('Email').value = '';
    await pass(AFTER_FILL);
    assert.equal(page.named('Email').value, '', 'the look ended');
    // An upload: the page may take half a minute to read it.
    page.named('Email').value = 'in';
    keeper.watch(true);
    await pass(30000);
    page.named('City').value = '';
    await pass(LOOK * 2);
    assert.equal(page.named('City').value, 'in');
    keeper.rest();
    page.named('Email').value = '';
    await pass(AFTER_UPLOAD);
    assert.equal(page.named('Email').value, '', 'sent: what the page empties now is no loss');
    assert.equal(page.scans, 0, 'and the page was never read again for boxes still in their place');
  } finally {
    mock.timers.reset();
  }
});
