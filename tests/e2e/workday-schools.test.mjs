// Workday's "School or University" prompt, one variant of it a page (tests/fixtures/workday-schools.html): what a tenant's
// search shows and how its rows take a click differ, and the school has to be chosen on each, in one search, with
// nothing else on the page pressed. "It searched University of Glasgow. It showed up, but it didn't click on the button
// to the left."
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, PROFILE } from './harness.mjs';

let h;
before(async () => {
  h = await launch();
  await h.setProfile({
    ...PROFILE,
    education: [
      {
        school: 'University of Glasgow',
        degree: 'BSc',
        field: 'Computing Science',
        gpa: '',
        classification: '2:1',
        location: 'Glasgow, Scotland',
        startDate: '2023-09',
        endDate: '2027-06',
      },
    ],
  });
});
after(() => h && h.close());

/** Fill the variant at `query` and read what the prompt registered, not what it shows. */
async function filled(query, settle = 0) {
  const page = await h.open(`workday-schools.html?${new URLSearchParams(query)}`);
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  if (settle) await new Promise((done) => setTimeout(done, settle));
  const out = await page.evaluate(() => {
    const field = document.getElementById('school');
    return {
      value: field.dataset.value,
      searched: field.dataset.searched.split('|'),
      picks: Number(field.dataset.picks || 0),
      open: document.querySelectorAll('[data-automation-id="activeListContainer"]').length,
      stray: document.getElementById('stray').textContent.trim(),
      result: document.getElementById('education-1--gradeAverage').value,
    };
  });
  assert.equal(out.open, 0, `${JSON.stringify(query)}: the list is closed again`);
  assert.equal(out.stray, '', `${JSON.stringify(query)}: nothing outside the prompt was pressed`);
  assert.equal(out.result, '2:1', 'the next box is filled');
  await page.close();
  return { ...out, unmatched: r.unmatched };
}

/** Your school, chosen once, from one search. */
async function chosen(query, value = 'University of Glasgow', picks = 1) {
  const out = await filled(query);
  const is = { value: out.value, searched: out.searched, picks: out.picks, unmatched: out.unmatched };
  assert.deepEqual(is, { value, searched: ['University of Glasgow'], picks, unmatched: [] }, JSON.stringify(query));
}

test('Workday school search: the radio or tick box to the left is pressed, whatever in the row takes the click', async () => {
  await chosen({});
  await chosen({ click: 'control' });
  await chosen({ multi: '' });
  await chosen({ multi: '', click: 'control' });
  // Something lies over the results (a cookie bar, a chat): the row is pressed, not what is on top of it.
  await chosen({ cover: '' });
});

test('Workday school search: results that are slow, or drawn anew under the mouse, are still chosen from', async () => {
  await chosen({ delay: 3500 });
  await chosen({ delay: 2000, quiet: '' });
  await chosen({ redraw: 'hover' });
  await chosen({ redraw: 'late' });
  // The pick goes to the server, and its chip comes 0.7 s later: not pressed a second time, which would untick it.
  await chosen({ slowpick: 700 });
  await chosen({ slowpick: 700, multi: '' });
  // The search's only match, listed and then picked by the prompt itself.
  await chosen({ self: '', options: 'University of Glasgow' });
  await chosen({ self: '', multi: '', options: 'University of Glasgow' });
});

test('Workday school search: yours further down the list, under its country, or with its place beside it', async () => {
  const campuses = 'University of Glasgow Dubai|University of Glasgow Singapore|University of Glasgow Kibble';
  await chosen({ virtual: '', options: `${campuses}|University of Glasgow` });
  await chosen({ virtual: '', redraw: 'hover', options: `${campuses}|University of Glasgow` });
  await chosen(
    { options: 'Singapore>University of Glasgow Singapore|United Kingdom>University of Glasgow' },
    'University of Glasgow',
    2, // its country, then the school
  );
  const placed = 'University of Glasgow, Glasgow, United Kingdom';
  await chosen({ options: `University of Glasgow, Dubai, United Arab Emirates|${placed}` }, placed);
});

test('Workday school search: a school the list lacks is left for you after one shorter search, never a near one', async () => {
  const both = ['University of Glasgow', 'Glasgow'];
  // "Glasgow" finds Glasgow Caledonian alone, which the prompt picks itself: taken off again.
  const none = await filled({ options: 'Glasgow Caledonian University|University of Strathclyde|Others' }, 600);
  assert.deepEqual([none.value, none.searched, none.unmatched], ['', both, ['School / university']]);
  const two = await filled({ options: 'Glasgow Caledonian University|Glasgow School of Art' }, 600);
  assert.deepEqual([two.value, two.searched, two.picks], ['', both, 0]);
  // The page says what to pick then.
  const help = 'If your school is not listed, please select Others';
  const other = await filled({ help, options: 'Glasgow Caledonian University|University of Strathclyde|Others' }, 600);
  assert.deepEqual([other.value, other.searched, other.unmatched], ['Others', [...both, 'Other'], []]);
});
