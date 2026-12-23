// Signing in to a made-up portal with the real background (portal.js): what it presses, sends, keeps and says, from the
// press of Fill until all is quiet. lib/signin.js's decisions one by one are in signin.test.js, real pages in
// tests/e2e/signin.test.mjs.
'use strict';
const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { browser, visit, EMAIL, USUAL } = require('./portal');

const OTHER = 'Another-Pass-2!';
let w;
before(async () => (w = await browser()));

test('Workday opens on “Create Account” and there is an account: signed in at once, nothing created, remembered', async () => {
  const p = await visit(w, { opens: 'signup', known: 'silent', account: [EMAIL, USUAL] });
  assert.match(await p.fill(), /Signing you in .* with your default password/);
  assert.ok(p.inside());
  assert.deepEqual(p.log.map((l) => l.which || l.do), ['to-signin', 'submit', 'login']); // prettier-ignore
  assert.deepEqual(
    p.logins().map((c) => [c.host, c.username, c.password, !!c.pending]),
    [['acme.wd3.myworkdayjobs.com', EMAIL, USUAL, false]],
  );
});

test('a site slow to make the account, or to open its form, is waited for', async () => {
  const p = await visit(w, { account: null, made: 'code', reload: false, delay: 9000 });
  const said = await p.fill();
  assert.doesNotMatch(said, /stopped after|opened nothing/);
  assert.match(said, /Enter the code emailed to you/);
  assert.ok(p.inside());
  assert.equal(p.sent('create').length, 1);
  assert.equal(p.logins().filter((c) => !c.pending).length, 1, 'the login of the account it made');
});

test('a wrong password your browser puts in the box is sent once, then the ones JobToFill has', async () => {
  const site = { manager: [EMAIL, OTHER], account: [EMAIL, USUAL], reload: true };
  const p = await visit(w, site);
  await p.fill();
  assert.deepEqual(p.sent(), [OTHER, USUAL]);
  assert.ok(p.inside());
  // One the site itself leaves in the box after refusing it, too; and with nothing else to try, it says so.
  const none = await visit(w, { ...site, account: [EMAIL, 'Lost-Pass-3!'], keeps: true }, { usual: '', said: true });
  assert.match(await none.fill(), /You have an account with Acme here, but it didn’t take that password/);
  await none.fill();
  assert.deepEqual(none.sent(), [OTHER]);
});

test('a page opening on “Create Account” whose “Sign In” asks for the email first: “Next” is asked for, then it signs in', async () => {
  const p = await visit(w, { opens: 'signup', emailFirst: true, account: [EMAIL, USUAL] });
  assert.match(await p.fill(), /Press “Next”: if Acme then asks for your password, JobToFill signs you in/);
  assert.ok(p.inside());
  assert.deepEqual(p.sent(), [USUAL]);
  assert.deepEqual(p.sent('create'), []);
});
