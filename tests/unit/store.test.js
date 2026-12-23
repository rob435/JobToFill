'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');

const JTF = load();
const { store } = JTF;

test.beforeEach(() => installChrome());

// The review queue's own choices, as they start: ask for an internship, no common ground, arrive in their morning.
const QUEUE = { ask: 'internship', commonGround: false, theirMorning: true, keepReady: 0, hideWritten: true };

test('store: Discover’s AI follows Settings until a provider with a key is chosen there', async () => {
  await store.setAiKey('sk-or-1', 'openrouter');
  await store.saveAiSettings({ provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' });
  assert.deepEqual((await store.getSettings()).discoverAi, { provider: '', model: '', effort: 'quick', ...QUEUE });
  let config = await store.discoverAiConfig();
  assert.deepEqual(
    [config.source, config.effort, config.provider, config.model, config.apiKey],
    ['settings', 'quick', 'openrouter', 'deepseek/deepseek-v4.1-flash', 'sk-or-1'],
  );
  assert.deepEqual(
    { ...(await store.aiConfig()), source: 'settings', effort: 'quick' },
    config,
    'the Settings’ config',
  );

  // Claude chosen for Discover but no key for it yet: still the Settings’ provider.
  await store.saveDiscoverAi({ provider: 'anthropic', effort: 'thorough' });
  config = await store.discoverAiConfig();
  assert.deepEqual([config.source, config.provider, config.effort], ['settings', 'openrouter', 'thorough']);

  // With a key: Claude, with the model saved for it under Settings (none: '' and ai.js uses its default).
  await store.setAiKey('sk-ant-1', 'anthropic');
  config = await store.discoverAiConfig();
  assert.deepEqual(
    [config.source, config.provider, config.model, config.apiKey, config.baseUrl],
    ['discover', 'anthropic', '', 'sk-ant-1', ''],
  );
  assert.equal(config.fallback.provider, 'openrouter', 'the Settings’ stand-in rule');
  await store.saveAiSettings({ provider: 'anthropic', model: 'claude-opus-5-5' });
  await store.saveAiSettings({ provider: 'openrouter' });
  assert.equal((await store.discoverAiConfig()).model, 'claude-opus-5-5', 'the model saved for Claude');
  await store.saveDiscoverAi({ model: 'claude-haiku-5-5' });
  config = await store.discoverAiConfig();
  assert.equal(config.model, 'claude-haiku-5-5', 'its own model wins');
  assert.equal((await store.aiConfig()).provider, 'openrouter', 'Settings are left alone');

  // Another provider forgets the model chosen for the last one; '' goes back to Settings; junk is refused.
  await store.saveDiscoverAi({ provider: 'deepseek' });
  assert.deepEqual((await store.getSettings()).discoverAi, {
    provider: 'deepseek',
    model: '',
    effort: 'thorough',
    ...QUEUE,
  });
  assert.equal((await store.discoverAiConfig()).source, 'settings', 'no DeepSeek key');
  await store.saveDiscoverAi({ provider: 'mystery', effort: 'max' });
  assert.deepEqual((await store.getSettings()).discoverAi, { provider: '', model: '', effort: 'quick', ...QUEUE });
  assert.deepEqual(store.DEFAULT_SETTINGS.discoverAi, { provider: '', model: '', effort: 'quick', ...QUEUE });

  // The queue's choices are kept; junk falls back to the defaults, and common ground is on only when set to true.
  await store.saveDiscoverAi({ ask: 'project', commonGround: true, theirMorning: false });
  assert.deepEqual(
    [(await store.getSettings()).discoverAi.ask, (await store.discoverAiConfig()).effort],
    ['project', 'quick'],
  );
  assert.equal((await store.getSettings()).discoverAi.commonGround, true);
  await store.saveDiscoverAi({ ask: 'beg', commonGround: 'yes', theirMorning: 0 });
  assert.deepEqual((await store.getSettings()).discoverAi, {
    provider: '',
    model: '',
    effort: 'quick',
    ask: 'internship',
    commonGround: false,
    theirMorning: true,
    keepReady: 0,
    hideWritten: true,
  });
  // Emails kept ready ahead: 5, 10 or 20, else off; firms written to stay hidden unless switched off.
  await store.saveDiscoverAi({ keepReady: 10, hideWritten: false });
  assert.deepEqual(
    [(await store.getSettings()).discoverAi.keepReady, (await store.getSettings()).discoverAi.hideWritten],
    [10, false],
  );
  await store.saveDiscoverAi({ keepReady: 7, hideWritten: 'no' });
  assert.deepEqual(
    [(await store.getSettings()).discoverAi.keepReady, (await store.getSettings()).discoverAi.hideWritten],
    [0, true],
  );
});

test('store: outreach records are created, merged, removed and kept to the newest 2000, drafts going first', async () => {
  const firm = { id: 'crd:1', name: 'Quiet Capital', domain: 'quiet.example', site: 'https://quiet.example', aum: 3 };
  const first = await store.setOutreach(firm.id, {
    firm,
    status: 'drafted',
    to: 'jane@quiet.example',
    subject: 'Summer internship',
    contact: { name: 'Jane Doe', title: 'Head of Talent', email: 'jane@quiet.example', guessed: false },
  });
  assert.deepEqual(first.firm, { id: 'crd:1', name: 'Quiet Capital', domain: 'quiet.example', site: firm.site });
  assert.equal(first.at, first.updatedAt);
  const sent = await store.setOutreach(firm.id, { status: 'sent' });
  assert.equal(sent.subject, 'Summer internship', 'merged');
  assert.equal(sent.contact.name, 'Jane Doe');
  assert.ok(sent.sentAt >= first.at);
  assert.equal(sent.at, first.at, 'first saved stays');
  await store.setOutreach(firm.id, { status: 'nonsense', notes: 'Called on Monday' });
  let all = await store.getOutreach();
  assert.deepEqual([all[firm.id].status, all[firm.id].notes], ['sent', 'Called on Monday']);
  await store.setOutreach(firm.id, { status: 'none' });
  assert.deepEqual(await store.getOutreach(), {});
  await store.setOutreach('a', { firm: { id: 'a', name: 'A' } });
  await store.removeOutreach('a');
  assert.deepEqual(await store.getOutreach(), {});

  // 2001 records, all written to: the one changed longest ago goes.
  const many = {};
  for (let i = 0; i < 2001; i++)
    many['f' + i] = { firm: { id: 'f' + i, name: 'Firm ' + i }, status: 'sent', updatedAt: 1000 + i, at: 1 };
  await chrome.storage.local.set({ outreach: many });
  await store.setOutreach('f2000', { notes: 'x' });
  all = await store.getOutreach();
  assert.equal(Object.keys(all).length, 2000);
  assert.ok(!all.f0 && all.f1 && all.f2000);
  assert.deepEqual(Object.keys(all).slice(0, 2), ['f2000', 'f1999'], 'newest first');

  // A draft goes before a firm written to, however old that is: one with a note, or replied, or closed after sending, stays.
  delete many.f2000;
  Object.assign(many.f1, { status: 'drafted' });
  Object.assign(many.f2, { status: 'drafted', notes: 'Call Jane' });
  Object.assign(many.f3, { status: 'closed', sentAt: 5 });
  await chrome.storage.local.set({ outreach: many });
  await store.setOutreach('new', { firm: { id: 'new', name: 'Newco' }, status: 'drafted' });
  all = await store.getOutreach();
  assert.equal(Object.keys(all).length, 2000);
  assert.deepEqual(
    ['f0', 'f1', 'f2', 'f3', 'new'].map((id) => !!all[id]),
    [true, false, true, true, true],
  );

  // Every one written to or Closed by hand (ranked as one): the draft just saved is still kept (the page shows it), and
  // the one changed longest ago goes, not the Closed one.
  const full = {};
  for (let i = 0; i < 2000; i++)
    full['g' + i] = { firm: { id: 'g' + i, name: 'Firm ' + i }, status: i ? 'sent' : 'closed', updatedAt: 1000 + i };
  full.g0.updatedAt = 1500;
  await chrome.storage.local.set({ outreach: full });
  const draft = await store.setOutreach('alpha', { firm: { id: 'alpha', name: 'Alpha' }, status: 'drafted' });
  all = await store.getOutreach();
  assert.equal(Object.keys(all).length, 2000);
  assert.ok(draft && all.alpha && all.g0 && !all.g1, 'the draft and the Closed firm kept, the oldest sent one gone');

  // Put back with its own date (a record that's there is dated now); a change worked out from the record as stored, or
  // nothing to change.
  await store.removeOutreach('alpha');
  await store.setOutreach('alpha', { firm: { id: 'alpha', name: 'Alpha' }, notes: 'Back' }, { at: 5000 });
  assert.equal((await store.getOutreach()).alpha.updatedAt, 5000);
  assert.ok((await store.setOutreach('alpha', { to: 'a@alpha.example' }, { at: 5000 })).updatedAt > 5000);
  const merged = await store.setOutreach('alpha', (old) => ({ notes: `${old.notes}\nReply from Jane` }));
  assert.equal(merged.notes, 'Back\nReply from Jane');
  assert.equal((await store.setOutreach('alpha', () => null)).notes, 'Back\nReply from Jane');
});

test('store: outreach travels in backups, imported only when it names its firms', async () => {
  assert.equal(await store.hasData(), false);
  await store.setOutreach('crd:2', { firm: { id: 'crd:2', name: 'Egerton Capital' }, status: 'replied' });
  assert.equal(await store.hasData(), true, 'an outreach record is worth a backup');
  assert.equal(store.backsUp('outreach'), true);
  const out = await store.exportData({ documents: false, passwords: false, history: false, keys: false });
  assert.equal(out.outreach['crd:2'].status, 'replied');
  installChrome();
  await store.importData({
    ...out,
    outreach: {
      ...out.outreach,
      bad: { firm: { name: '' }, status: 'sent' },
      worse: 'text',
      odd: { firm: { id: 'odd', name: 'Odd & Co' }, status: 'lost' },
    },
  });
  const all = await store.getOutreach();
  assert.deepEqual(Object.keys(all).sort(), ['crd:2', 'odd']);
  assert.equal(all.odd.status, 'drafted', 'an unknown status becomes drafted');
  // A backup without outreach leaves the records alone.
  await store.importData({ ...out, outreach: undefined });
  assert.equal(Object.keys(await store.getOutreach()).length, 2);
});

test('store: an imported outreach record’s times are made numbers, so the export can date it', async () => {
  const before = Date.now();
  const out = await store.exportData({ documents: false, passwords: false, history: false, keys: false });
  await store.importData({
    ...out,
    outreach: {
      undated: { firm: { id: 'undated', name: 'Undated LLP' }, status: 'sent', sentAt: 'soon' },
      texty: { firm: { id: 'texty', name: 'Texty & Co' }, updatedAt: '1767225600000', at: '2026-01-01', sentAt: 1e20 },
    },
  });
  const all = await store.getOutreach();
  const { undated, texty } = all;
  assert.ok(undated.updatedAt >= before && undated.updatedAt <= Date.now(), 'no updatedAt: imported now');
  assert.equal(undated.at, undated.updatedAt);
  assert.ok(!('sentAt' in undated), 'a sentAt that isn’t a time goes');
  assert.deepEqual([texty.updatedAt, texty.at], [1767225600000, Date.parse('2026-01-01')]);
  assert.ok(!('sentAt' in texty), 'past the dates a Date can hold');
  // What the outreach export does with each record.
  for (const rec of Object.values(all))
    assert.match(new Date(rec.sentAt || rec.updatedAt).toISOString(), /^\d{4}-\d\d-\d\d/);
  // Marked as sent later: dated then.
  assert.ok((await store.setOutreach('undated', { status: 'sent', notes: 'x' })).sentAt >= before);
});

test('store: the Discover cache keeps the lists whole and checks per firm, the newest 300', async () => {
  assert.deepEqual(await store.getDiscoverCache(), {
    trackr: null,
    hn: null,
    listed: null,
    careers: {},
    contacts: {},
    research: {},
    hooks: {},
    typed: {},
    queue: null,
  });
  const hn = { posts: [{ id: 1 }], threads: [{ id: 9, title: 'Ask HN: Who is hiring? (November 2026)' }], at: 5 };
  const listed = { names: ['jane street'], domains: ['janestreet.com'], at: 6 };
  // Simplify's 3,000 roles aren't kept: only its names and domains are used.
  await store.setDiscoverCache({ hn, listed: { ...listed, roles: [{ company: 'Jane Street', title: 'SWE Intern' }] } });
  await store.setDiscoverCache({ contacts: { a: { at: 1, result: { status: 'found' } } } });
  await store.setDiscoverCache({ contacts: { b: { at: 2, result: { status: 'none' } } }, careers: { a: { at: 3 } } });
  let cache = await store.getDiscoverCache();
  assert.deepEqual(cache.hn, hn);
  assert.deepEqual(cache.listed, listed);
  assert.deepEqual(Object.keys(cache.contacts).sort(), ['a', 'b'], 'merged per firm');
  assert.deepEqual(Object.keys(cache.careers), ['a']);
  await store.setDiscoverCache({ research: { a: { at: 4, result: { people: [] } } } });
  assert.deepEqual((await store.getDiscoverCache()).research, { a: { at: 4, result: { people: [] } } });
  // Addresses typed in to write to, per firm.
  await store.setDiscoverCache({ typed: { a: { at: 4, list: [{ address: 'jane@acme.com', name: 'Jane' }] } } });
  assert.deepEqual((await store.getDiscoverCache()).typed.a.list, [{ address: 'jane@acme.com', name: 'Jane' }]);
  // Reasons to write are kept per firm too; the review queue is kept whole, and an empty one clears it.
  await store.setDiscoverCache({
    hooks: { a: { at: 5, result: { hooks: [] } } },
    queue: { items: [{ id: 'a' }], at: 7 },
  });
  cache = await store.getDiscoverCache();
  assert.deepEqual(
    [cache.hooks.a.at, cache.queue],
    [5, { items: [{ id: 'a' }], at: 7, cleared: [], declined: {}, alerts: [], savedAt: 0 }],
  );
  // The alerts not yet read go with it, for the Discover tab it's handed to.
  await store.setDiscoverCache({ queue: { items: [], alerts: [{ text: 'Couldn’t send', show: 'a' }], savedAt: 9 } });
  assert.deepEqual((await store.getDiscoverCache()).queue.alerts, [{ text: 'Couldn’t send', show: 'a' }]);
  await store.setDiscoverCache({ queue: { items: 'junk' } });
  assert.equal((await store.getDiscoverCache()).queue, null);
  const lots = {};
  for (let i = 0; i < 305; i++) lots['x' + i] = { at: 100 + i, result: {} };
  await store.setDiscoverCache({ contacts: lots });
  cache = await store.getDiscoverCache();
  assert.equal(Object.keys(cache.contacts).length, 300);
  assert.ok(!cache.contacts.a && cache.contacts.x304, 'the oldest go');
  assert.equal(store.backsUp('discoverCache'), false);
  // A cache kept before then loses its roles when read, and so on its next write.
  await chrome.storage.local.set({ discoverCache: { listed: { ...listed, roles: [{ title: 'x' }] } } });
  assert.deepEqual((await store.getDiscoverCache()).listed, listed);
  await store.setDiscoverCache({ careers: { a: { at: 1 } } });
  assert.deepEqual((await chrome.storage.local.get('discoverCache')).discoverCache.listed, listed);
});

test('store: aiQuestionnaires is opt-in (off by default), coerced strictly, and travels in backups', async () => {
  assert.equal(store.DEFAULT_SETTINGS.aiQuestionnaires, false);
  assert.equal(store.DEFAULT_SETTINGS.revision, 2, 'revision is not bumped');
  assert.equal((await store.getSettings()).aiQuestionnaires, false, 'fresh install');

  // Settings saved before aiQuestionnaires existed, or with non-boolean junk, stay off.
  await chrome.storage.local.set({ settings: { revision: 2, aiAnswers: true } });
  assert.equal((await store.getSettings()).aiQuestionnaires, false);
  await chrome.storage.local.set({ settings: { revision: 2, aiQuestionnaires: 'true' } });
  assert.equal((await store.getSettings()).aiQuestionnaires, false);

  await store.saveSettings({ aiQuestionnaires: 'yes' });
  assert.equal((await store.getSettings()).aiQuestionnaires, false, 'non-boolean opt-in rejected');
  await store.saveSettings({ aiQuestionnaires: true });
  assert.equal((await store.getSettings()).aiQuestionnaires, true);

  // Round-trips in backup files; older backups without the key default to false.
  const exported = JSON.parse(JSON.stringify(await store.exportData()));
  assert.equal(exported.settings.aiQuestionnaires, true);
  installChrome();
  await store.importData(exported);
  assert.equal((await store.getSettings()).aiQuestionnaires, true);

  delete exported.settings.aiQuestionnaires;
  installChrome();
  await store.importData(exported);
  assert.equal((await store.getSettings()).aiQuestionnaires, false);
});

test('store: mergeLearned updates safe profile paths, ignores invalid/secret paths, and deduplicates custom answers', async () => {
  const { profile } = await store.getActive();
  const updated = await store.mergeLearned(profile.id, {
    profilePatches: {
      'personal.username': '  ada_lovelace  ',
      'personal.displayName': 'Ada L.',
      'billing.city': 'Oxford',
      'billing.sameAsShipping': false,
      'education.0.school': 'Imperial College London',
      skills: 'Python, SQL',
      // Invalid, empty, metadata and secret paths are ignored.
      '': 'ignored',
      '   ': 'ignored',
      id: 'hacked',
      name: 'Hacked',
      customAnswers: 'not-an-array',
      personal: 'not-an-object',
      'personal.a.b': 'too-deep',
      'education.99.school': 'out-of-range',
      '__proto__.polluted': 'yes',
      'constructor.prototype.polluted': 'yes',
      'account.password': 'hunter2',
      'cc.number': '4242424242424242',
      'cc.cvc': '123',
      'personal.password': 'secret',
      'personal.iban': 'GB00',
      'billing.cardNumber': '4242',
      'contact.apiKey': 'sk-123',
    },
    customAnswers: [
      { question: 'T-Shirt Size?', answer: 'M' },
      { question: 'T-shirt size', answer: 'L', scope: 'host', host: 'Events.Example.COM', matchMode: 'exact' },
      // Secret custom answers are never saved.
      { question: 'Password', answer: 'hunter2' },
      { question: 'Card number', answer: '4242 4242 4242 4242' },
      { question: 'CVV', answer: '123' },
      { question: 'IBAN', answer: 'GB00' },
      // Blank question or answer ignored.
      { question: '', answer: 'nope' },
      { question: 'Dietary requirements', answer: '   ' },
    ],
  });

  assert.equal(updated.id, profile.id);
  assert.equal(updated.personal.username, 'ada_lovelace');
  assert.equal(updated.personal.displayName, 'Ada L.');
  assert.equal(updated.billing.city, 'Oxford');
  assert.equal(updated.billing.sameAsShipping, false);
  assert.equal(updated.education[0].school, 'Imperial College London');
  assert.equal(updated.skills, 'Python, SQL');
  assert.equal({}.polluted, undefined, 'no prototype pollution');
  assert.equal(updated.personal.password, undefined);
  assert.equal(updated.personal.iban, undefined);
  assert.equal(updated.billing.cardNumber, undefined);
  assert.equal(updated.contact.apiKey, undefined);
  assert.equal(updated.account, undefined);
  assert.equal(updated.cc, undefined);

  assert.equal(updated.customAnswers.length, 2);
  const [globalEntry, hostEntry] = updated.customAnswers;
  assert.equal(globalEntry.question, 'T-Shirt Size?');
  assert.equal(globalEntry.answer, 'M');
  assert.equal(globalEntry.scope, 'any');
  assert.equal(globalEntry.host, '');
  assert.equal(globalEntry.matchMode, 'smart');
  assert.equal(globalEntry.source, 'learned');
  assert.match(globalEntry.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  assert.equal(hostEntry.scope, 'host');
  assert.equal(hostEntry.host, 'events.example.com');
  assert.equal(hostEntry.matchMode, 'exact');
  assert.equal(hostEntry.source, 'learned');

  // Re-learning updates matching normalised question + scope + host in place (keeping id) and supports array patches.
  const second = await store.mergeLearned(null, {
    profilePatches: [{ path: 'address.city', value: 'London' }],
    customAnswers: [
      { question: 't-shirt size', value: 'XL', scope: 'any', host: 'ignored.example' },
      { question: 'T-shirt size', answer: 'S', scope: 'host', host: 'events.example.com', matchMode: 'bogus' },
      { question: 'Dietary requirements', answer: 'Vegetarian' },
    ],
  });
  assert.equal(second.address.city, 'London');
  assert.equal(second.customAnswers.length, 3);
  const updatedGlobal = second.customAnswers.find((a) => a.id === globalEntry.id);
  const updatedHost = second.customAnswers.find((a) => a.id === hostEntry.id);
  assert.equal(updatedGlobal.answer, 'XL');
  assert.equal(updatedGlobal.scope, 'any');
  assert.equal(updatedGlobal.host, '');
  assert.equal(updatedHost.answer, 'S');
  assert.equal(updatedHost.matchMode, 'smart', 'unknown matchMode defaults to smart');

  // Concurrent mergeLearned calls are serialised via exclusive() and do not drop each other.
  await Promise.all([
    store.mergeLearned(profile.id, {
      profilePatches: { 'personal.firstName': 'Ada' },
      customAnswers: [{ question: 'Time zone', answer: 'Europe/London' }],
    }),
    store.mergeLearned(profile.id, {
      profilePatches: { 'personal.lastName': 'Lovelace' },
      customAnswers: [{ question: 'Accessibility notes', answer: 'None' }],
    }),
  ]);
  const finalProfile = (await store.getActive()).profile;
  assert.equal(finalProfile.personal.firstName, 'Ada');
  assert.equal(finalProfile.personal.lastName, 'Lovelace');
  assert.equal(finalProfile.customAnswers.length, 5);

  await assert.rejects(store.mergeLearned('does-not-exist', { profilePatches: { skills: 'C' } }), /Profile not found/);
});

test('store: a letter or an application’s answers a full list pushes out can be put back', async () => {
  for (let i = 1; i <= 27; i++)
    await store.saveLetter({
      firm: `Firm ${i}`,
      letter: { paragraphs: [`Letter ${i}`] },
      header: { name: 'Ada' },
      text: `Letter ${i}`,
      pdf: { name: 'x.pdf', size: 9, dataUrl: 'data:application/pdf;base64,AAAA' },
    });
  assert.equal((await store.getLetters()).length, 25);
  const old = await store.getOldLetters();
  assert.deepEqual(
    old.map((l) => [l.firm, l.text, l.pdf, l.pdfStale]),
    [
      ['Firm 2', 'Letter 2', null, true],
      ['Firm 1', 'Letter 1', null, true],
    ],
    'its PDF is laid out again from its text',
  );
  await store.unshelve('letters', old[1].id);
  const [top] = await store.getLetters();
  assert.deepEqual([top.firm, top.old], ['Firm 1', undefined]);
  assert.deepEqual(
    (await store.getOldLetters()).map((l) => l.firm),
    ['Firm 3', 'Firm 2'],
  );
  await store.dropShelved('letters', old[0].id);
  await store.dropShelved('letters', null);
  assert.deepEqual(await store.getOldLetters(), []);
  // One of Quick apply's own lasts only as long as its result.
  await chrome.storage.local.set({ letters: Array.from({ length: 25 }, (_, i) => ({ id: `q${i}`, quick: true })) });
  await store.saveLetter({ firm: 'New', text: 'x' });
  assert.deepEqual(await store.getOldLetters(), []);
});

test('store: older answers travel in a backup and come back to their shelf', async () => {
  const saved = (i) => ({
    id: `a${i}`,
    at: i,
    url: `https://x.example/${i}`,
    entries: [{ question: 'Why?', answer: 'x' }],
  });
  await chrome.storage.local.set({ answers: Array.from({ length: 80 }, (_, i) => saved(i + 1)) });
  await store.saveAnswers({
    url: 'https://y.example',
    profileId: 'p',
    entries: [{ question: 'Why us?', answer: 'y' }],
  });
  assert.deepEqual(
    (await store.getOldAnswers()).map((e) => e.id),
    ['a80'],
  );
  await store.saveProfile({ id: 'p1', name: 'Ada' });
  const backup = await store.exportData({ history: true });
  assert.equal(backup.answers.length, 81);
  installChrome();
  await store.importData(structuredClone(backup));
  assert.equal((await store.getAnswers()).length, 80);
  assert.deepEqual(
    (await store.getOldAnswers()).map((e) => e.id),
    ['a80'],
  );
  assert.ok((await store.getTidy()).since > 0, 'and its time starts again');
});

test('store: a full disk lets go of what a page fetches again, never of anything written', async () => {
  const real = chrome.storage.local;
  let room = false;
  chrome.storage.local = {
    ...real,
    set: async (items) => {
      if (!room && !('jobsCache' in items && Object.keys(items).length === 1)) throw new Error('QUOTA_BYTES exceeded');
      return real.set(items);
    },
    remove: async (keys) => {
      room = true;
      return real.remove(keys);
    },
  };
  await real.set({
    jobsCache: { a: 1 },
    discoverCache: { trackr: { at: 1 }, queue: { items: ['draft'] }, typed: { x: 1 } },
  });
  await store.saveLetter({ firm: 'Acme', text: 'Dear Acme' });
  const kept = real._dump();
  assert.deepEqual([kept.letters[0].text, kept.jobsCache], ['Dear Acme', undefined]);
  assert.deepEqual(kept.discoverCache, { queue: { items: ['draft'] }, typed: { x: 1 } });
  await real.set({ jobsCache: { a: 1 } });
  // Still no room: the failure is said, and the review queue and the addresses typed by hand are as they were.
  room = false;
  chrome.storage.local.remove = async (keys) => real.remove(keys);
  await assert.rejects(store.saveLetter({ firm: 'Umbrella', text: 'x' }), /QUOTA/);
  assert.deepEqual(real._dump().discoverCache, { queue: { items: ['draft'] }, typed: { x: 1 } });
  // Nothing left to let go of: the same.
  room = false;
  await real.remove(['jobsCache', 'discoverCache']);
  await assert.rejects(store.saveLetter({ firm: 'Initech', text: 'x' }), /QUOTA/);
});

test('store: the shortlist is changed under one lock, and never past its limit', async () => {
  const add = (n) => store.updateShortlist('p1', (list) => [...list, { url: `https://x.example/${n}` }]);
  await Promise.all([add(1), add(2), add(3)]);
  assert.equal((await store.getShortlist('p1')).length, 3);
  assert.equal((await store.updateShortlist('p1', () => null)).length, 3);
  await chrome.storage.local.set({ 'shortlist:p1': Array.from({ length: 1000 }, () => ({})) });
  await assert.rejects(add(4), /shortlist is full \(1,000 roles\)/);
  assert.equal((await store.updateShortlist('p1', (l) => l.slice(1))).length, 999);
});

const OLD_AI = { provider: 'openrouter', model: '', baseUrl: '', models: {}, fallback: true, backupKeys: true };
/** The settings as an earlier version left them (`ai` has no `moved` yet), then as they read now. */
async function upgraded(ai, more, aiKeys = { openrouter: 'sk-or-1' }) {
  installChrome();
  await chrome.storage.local.set({ aiKeys, settings: { revision: 2, ai: { ...OLD_AI, ...ai }, ...more } });
  return (await store.getSettings()).ai;
}

test('store: a model Settings used to suggest moves to the one that took its place, once, with a way back', async () => {
  let ai = await upgraded({
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    models: { anthropic: 'claude-sonnet-5-5', openrouter: 'anthropic/claude-opus-5.5', deepseek: 'deepseek-reasoner' },
  });
  assert.deepEqual(ai.models, {
    anthropic: 'claude-sonnet-5-6',
    openrouter: 'anthropic/claude-opus-5.6',
    deepseek: 'deepseek-flash',
  });
  assert.equal(ai.model, 'claude-sonnet-5-6');
  assert.deepEqual(ai.moved, {
    anthropic: { provider: 'anthropic', from: 'claude-sonnet-5-5', to: 'claude-sonnet-5-6' },
    openrouter: { provider: 'openrouter', from: 'anthropic/claude-opus-5.5', to: 'anthropic/claude-opus-5.6' },
    deepseek: { provider: 'deepseek', from: 'deepseek-reasoner', to: 'deepseek-flash', gone: true },
  });
  assert.deepEqual((await chrome.storage.local.get('settings')).settings.ai.models, ai.models, 'kept, not worked out');

  // Back again: and it stays, however often the settings are read or saved.
  await store.settleMovedModel('anthropic');
  ai = (await store.getSettings()).ai;
  assert.deepEqual([ai.model, ai.models.anthropic], ['claude-sonnet-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(Object.keys(ai.moved), ['openrouter', 'deepseek']);
  await store.saveAiSettings({ fallback: false });
  assert.equal((await store.aiConfig()).model, 'claude-sonnet-5-5');
  // "OK" leaves the new one, and says no more about it; a model its provider switched off can't be gone back to.
  await store.settleMovedModel('openrouter', { keep: true });
  await store.settleMovedModel('deepseek');
  ai = (await store.getSettings()).ai;
  assert.deepEqual([ai.models.openrouter, ai.models.deepseek], ['anthropic/claude-opus-5.6', 'deepseek-flash']);
  assert.deepEqual(ai.moved, {});
});

test('store: every older Claude moves to the current one of its kind, and what is current, dated or chosen since stays', async () => {
  for (const [from, to] of [
    ['claude-opus-5', 'claude-opus-5-6'],
    ['claude-opus-4-8', 'claude-opus-5-6'],
    ['claude-sonnet-4-6', 'claude-sonnet-5-6'],
    ['claude-haiku-4-5', 'claude-haiku-5-5'],
    ['claude-fable-5-1', 'claude-fable-5-2'],
  ]) {
    const ai = await upgraded({ provider: 'anthropic', model: from, models: { anthropic: from } });
    assert.deepEqual([ai.model, ai.moved.anthropic.from], [to, from]);
  }
  // Current already, or a dated id, typed to stay put.
  for (const model of ['claude-haiku-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5-20260901', 'claude-sonnet-5-6']) {
    const ai = await upgraded({ provider: 'anthropic', model, models: { anthropic: model } });
    assert.deepEqual([ai.model, ai.moved], [model, {}]);
  }
  // Their own server may call a model anything.
  const own = await upgraded({ provider: 'custom', model: 'deepseek-chat', models: { custom: 'deepseek-chat' } });
  assert.deepEqual([own.model, own.moved], ['deepseek-chat', {}]);
  // Opus 5.6 has no fast mode, and takes 5.5's place all the same.
  const opus = { provider: 'anthropic', model: 'claude-opus-5-5', models: { anthropic: 'claude-opus-5-5' } };
  assert.equal((await upgraded({ ...opus, fast: true })).model, 'claude-opus-5-6');
  assert.equal((await upgraded({ ...opus, fast: false })).model, 'claude-opus-5-6');
  // Chosen since the move: the note goes with the next choice.
  await store.saveAiSettings({ fallback: false, provider: 'anthropic', model: 'claude-opus-5-6' });
  assert.ok((await store.getSettings()).ai.moved.anthropic);
  await store.saveAiSettings({ provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.deepEqual((await store.getSettings()).ai.moved, {});
  assert.equal((await store.getSettings()).ai.model, 'claude-opus-5-5', 'and this one stays');

  installChrome();
  await store.saveAiSettings({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
  assert.equal((await store.getSettings()).ai.model, 'claude-sonnet-5-5', 'chosen on this version');
});

test('store: the AI starts on Claude, and whoever set another provider up stays on it', async () => {
  installChrome();
  assert.deepEqual([(await store.aiConfig()).provider, (await store.aiConfig()).model], ['anthropic', '']);
  // An earlier version's OpenRouter, never set up: Claude, with nothing to say about a model that was never chosen.
  const ai = await upgraded({}, {}, {});
  assert.deepEqual([ai.provider, ai.model, ai.moved], ['anthropic', '', {}]);
  // Chosen since, before the key is there: it stays chosen.
  await store.saveAiSettings({ provider: 'openrouter' });
  assert.equal((await store.getSettings()).ai.provider, 'openrouter');

  const on = async (...args) => (await upgraded(...args)).provider;
  assert.equal(await on({}), 'openrouter', 'it has a key');
  assert.equal(await on({}, {}, { deepseek: 'sk-1' }), 'openrouter', 'a key for the stand-in');
  assert.equal(await on({ model: 'deepseek/x' }, {}, {}), 'openrouter', 'a model was chosen');
  assert.equal(await on({ provider: 'deepseek' }, {}, {}), 'deepseek');
  assert.equal(
    await on({ provider: 'custom', baseUrl: 'http://localhost:11434/v1' }, {}, {}),
    'custom',
    'needs no key',
  );
  // Older still: one key, and no word of a provider.
  installChrome();
  await chrome.storage.local.set({ aiKey: 'sk-or-old', settings: { revision: 2 } });
  assert.deepEqual(await store.getAiKeys(), { openrouter: 'sk-or-old' });
  assert.equal((await store.aiConfig()).provider, 'openrouter');
});

test('store: a choice left to the default follows it and says so; Discover’s model and old backups move too', async () => {
  // Claude chosen, the key pasted, the model never touched.
  let ai = await upgraded({ provider: 'anthropic' });
  assert.equal(ai.model, '');
  assert.deepEqual([ai.moved.anthropic.from, ai.moved.anthropic.to], ['claude-sonnet-5-5', 'claude-sonnet-5-6']);
  await store.settleMovedModel('anthropic');
  assert.equal((await store.aiConfig()).model, 'claude-sonnet-5-5');
  // The version before kept one model, for the provider chosen then.
  ai = await upgraded({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' });
  assert.equal(ai.model, 'anthropic/claude-sonnet-5.6');

  const discoverAi = { provider: 'anthropic', model: 'claude-opus-5-5' };
  ai = await upgraded({ provider: 'openrouter', model: '' }, { discoverAi });
  assert.equal((await store.getSettings()).discoverAi.model, 'claude-opus-5-6');
  assert.deepEqual(ai.moved, {
    discover: { provider: 'anthropic', from: 'claude-opus-5-5', to: 'claude-opus-5-6' },
  });
  const backup = JSON.parse(JSON.stringify(await store.exportData()));
  await store.settleMovedModel('discover');
  assert.equal((await store.getSettings()).discoverAi.model, 'claude-opus-5-5');
  assert.deepEqual((await store.getSettings()).ai.models, { openrouter: '' }, 'Settings’ own choice is left alone');

  // Restoring a backup from before moves what's in it; one made since is taken as it is.
  installChrome();
  await store.importData({ ...backup, settings: { ...backup.settings, ai: { ...OLD_AI, provider: 'anthropic' } } });
  assert.ok((await store.getSettings()).ai.moved.anthropic);
  installChrome();
  const kept = { ...backup.settings.ai, moved: {}, provider: 'anthropic', model: 'claude-sonnet-5-5' };
  await store.importData({ ...backup, settings: { ...backup.settings, ai: kept } });
  assert.equal((await store.getSettings()).ai.model, 'claude-sonnet-5-5');
});
