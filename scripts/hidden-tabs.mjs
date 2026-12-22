// What filling a form in a tab nobody is looking at costs: Apply for me (no AI) on each fixture, in the tab in front, in one
// behind another, and in one that has been behind for a while, in a real window whose hidden tabs Chrome slows down as it
// does for people (Playwright switches that off). Prints how long each took, and what it filled.
//   xvfb-run -a node scripts/hidden-tabs.mjs <fixture.html> […more] [--wait 330]   (--wait: seconds behind, first)
process.env.HEADED = '1';
const { launch, PROFILE, RESUME_PDF, until } = await import('../tests/e2e/harness.mjs');

const args = process.argv.slice(2);
const at = args.indexOf('--wait');
const wait = at < 0 ? 0 : Number(args.splice(at, 2)[1]);
if (!args.length) {
  console.error('Usage: xvfb-run -a node scripts/hidden-tabs.mjs <fixture.html> […more] [--wait 330]');
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Let a page know whether it is really in view. Playwright tells every page that it is, and only the session that said so
 * can take it back: the page's own, inside Playwright.
 */
async function honest(h, page) {
  const session = h.context._connection.toImpl(page).delegate._mainFrameSession._client;
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

/** Apply for me on a fixture, in a tab in front or behind another for `behind` seconds: → what came of it. */
async function measure(h, other, file, behind) {
  const page = await h.open(file);
  await honest(h, page);
  if (behind != null) await other.bringToFront();
  await sleep((behind || 0) * 1000 + 1000);
  const seen = await page.evaluate('document.visibilityState');
  if ((seen === 'hidden') !== (behind != null)) throw new Error(`the tab is ${seen}: this measures nothing`);
  const tab = await h.tabId(page);
  const from = Date.now();
  await h.handler('jtf:autopilot', page);
  const run = await until(
    h.bg,
    async (id) => {
      const r = await globalThis.JTFBackground.runStatus(id);
      return r && r.state !== 'running' ? r : null;
    },
    tab,
    15 * 60000,
  ).catch(() => null);
  const seconds = Math.round((Date.now() - from) / 100) / 10;
  await page.close();
  return {
    tab: `${seen}${behind ? ` for ${behind} s` : ''}`,
    seconds,
    filled: run ? run.filled : null,
    steps: run ? run.steps : null,
    ended: run ? `${run.state}: ${run.message.slice(0, 90)}` : 'never',
  };
}

const h = await launch({ slowsHidden: true });
try {
  const id = await h.setProfile(PROFILE);
  await h.bg(
    ([profileId, dataUrl]) =>
      globalThis.JTF.store.setDoc(profileId, 'resume', {
        name: 'ada_cv.pdf',
        type: 'application/pdf',
        size: dataUrl.length,
        dataUrl,
      }),
    [id, RESUME_PDF],
  );
  const other = await h.context.newPage();
  await other.goto(h.url('index.html'));
  await honest(h, other);
  for (const file of args) {
    console.log(`\n${file}`);
    for (const behind of [undefined, 0, ...(wait ? [wait] : [])]) {
      const r = await measure(h, other, file, behind);
      console.log(
        `  ${r.tab.padEnd(20)} ${String(r.seconds).padStart(6)} s  ${r.filled} filled, ${r.steps} steps gone on  (${r.ended})`,
      );
    }
  }
} finally {
  await h.close();
}
