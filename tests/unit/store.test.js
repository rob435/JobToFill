'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');

const JTF = load();
const { store } = JTF;

test.beforeEach(() => installChrome());

test('store: Discover’s AI follows Settings until a provider with a key is chosen there', async () => {
  await store.setAiKey('sk-or-1', 'openrouter');
  await store.saveAiSettings({ provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' });
  assert.deepEqual((await store.getSettings()).discoverAi, { provider: '', model: '', effort: 'quick' });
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
  assert.deepEqual((await store.getSettings()).discoverAi, { provider: 'deepseek', model: '', effort: 'thorough' });
  assert.equal((await store.discoverAiConfig()).source, 'settings', 'no DeepSeek key');
  await store.saveDiscoverAi({ provider: 'mystery', effort: 'max' });
  assert.deepEqual((await store.getSettings()).discoverAi, { provider: '', model: '', effort: 'quick' });
  assert.deepEqual(store.DEFAULT_SETTINGS.discoverAi, { provider: '', model: '', effort: 'quick' });
});

test('store: outreach records are created, merged, removed and kept to the newest 500', async () => {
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

  // 501 records: the one changed longest ago goes.
  const many = {};
  for (let i = 0; i < 501; i++)
    many['f' + i] = { firm: { id: 'f' + i, name: 'Firm ' + i }, status: 'sent', updatedAt: 1000 + i, at: 1 };
  await chrome.storage.local.set({ outreach: many });
  await store.setOutreach('f500', { notes: 'x' });
  all = await store.getOutreach();
  assert.equal(Object.keys(all).length, 500);
  assert.ok(!all.f0 && all.f1 && all.f500);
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
