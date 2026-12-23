// Signing in to a made-up portal with the real background (portal.js): what it presses, sends, keeps and says, from the
// press of Fill until all is quiet. lib/signin.js's decisions one by one are in signin.test.js, real pages in
// tests/e2e/signin.test.mjs.
'use strict';
const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { browser, visit, EMAIL, UNI, USUAL } = require('./portal');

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

for (const [way, site] of [
  ['its emailed code', { made: 'code-signin' }],
  ['the page that asks for the email', { made: 'signin', emailFirst: true }],
])
  test(`the password refused while there was no account signs in to the one just made, after ${way}`, async () => {
    const p = await visit(w, { ...site, host: 'careers.acme.com', account: null });
    await p.fill();
    assert.deepEqual([p.sent(), p.sent('create')], [[USUAL, USUAL], [USUAL]]);
    assert.ok(p.inside());
    assert.deepEqual(
      p.logins().map((c) => [c.password, !!c.pending]),
      [[USUAL, false]],
    );
  });

test('a new account wants the link in its email: told once, and your next Fill signs in', async () => {
  const p = await visit(w, { host: 'careers.acme.com', made: 'link', keeps: true });
  assert.match(await p.fill(), /Account created on careers\.acme\.com\. Open the link it emailed you, then press Fill/);
  // Pressed too early, it is tried: the site says so again, and so does JobToFill.
  assert.match(await p.fill(), /still says your account isn’t verified: open the link in its email yourself/);
  p.verify();
  await p.fill();
  assert.ok(p.inside());
  assert.equal(p.sent('create').length, 1);
});

test('a page opening on “Create Account” again, minutes after the account was made or found to exist: signed in on', async () => {
  // Its link was opened from the inbox, and the job's _Apply_ pressed anew.
  const p = await visit(w, { host: 'careers.acme.com', made: 'link' });
  await p.fill();
  p.verify();
  p.site.opens = 'signup';
  p.open();
  await w.pass(1200);
  await p.fill();
  assert.equal(p.sent('create').length, 1);
  assert.ok(p.inside());
  // Its password was another, and has been changed by the site's email.
  const q = await visit(w, { known: 'silent', account: [EMAIL, OTHER] });
  assert.match(await q.fill(), /You have an account with Acme here, but it didn’t take your default password/);
  assert.equal(q.sent('create').length, 1, 'nothing said that there was one');
  q.db.get(EMAIL).password = USUAL;
  await w.send({ type: 'jtf:signin-noted', reset: true });
  q.site.opens = 'signup';
  q.open();
  await w.pass(1200);
  await q.fill();
  assert.ok(q.inside());
  assert.equal(q.sent('create').length, 1);
});

test('Fill pressed again while the next password is on its way: the old refusal still showing is no answer to it', async () => {
  const saved = [{ username: EMAIL, password: OTHER }];
  const p = await visit(w, { account: [EMAIL, USUAL], reload: false, delay: 4000, keeps: true }, { saved });
  await p.fill(9000);
  assert.deepEqual(p.sent(), [OTHER, USUAL], 'refused, and the next one sent');
  assert.match(await p.fill(1500), /Waiting for acme\.wd3\.myworkdayjobs\.com to answer the sign-in/);
  await w.pass(60e3);
  assert.ok(p.inside());
  assert.equal(p.logins()[0].password, USUAL, 'the one that worked is kept in place of the old one');
});

test('Fill pressed while the sign-in you sent yourself is on its way: yours is waited for, and nothing sent over it', async () => {
  const p = await visit(w, { account: [EMAIL, OTHER], reload: false, delay: 4000 });
  await p.signIn(EMAIL, OTHER, 1000);
  assert.match(await p.fill(), /Waiting for .* to answer the sign-in…[^]*Remember this sign-in for Acme\?$/);
  assert.deepEqual(p.sent(), [OTHER]);
  assert.deepEqual(p.logins(), [], 'nor is any other kept for having got in');
});

test('Fill pressed again before JobToFill has read the answer: it says what came of the first', async () => {
  const p = await visit(w, { account: [EMAIL, OTHER], refuses: 'silent' });
  await p.fill(1500);
  assert.match(await p.fill(), /came back without saying whether it took the sign-in/);
  assert.equal(p.flow(), null);
  assert.deepEqual(p.sent(), [USUAL]);
});

test('you change the email, as it says to, and the password JobToFill put in is taken: that login is kept under it', async () => {
  const saved = [{ username: EMAIL, password: OTHER }];
  const p = await visit(w, { account: [UNI, OTHER], keeps: true }, { saved, usual: '' });
  assert.match(await p.fill(), /if your account is under ada@uni\.example\.ac\.uk, sign in with that/);
  await p.signIn(UNI);
  assert.ok(p.inside());
  assert.deepEqual(
    p.logins().map((c) => [c.username, c.password]),
    [[UNI, OTHER]],
  );
});
