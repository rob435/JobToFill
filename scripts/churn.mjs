// How much a fill fidgets: runs the real extension on fixtures (or live pages) and prints, for every field, how often its
// answer was rewritten, its list reopened, the focus taken and its outline redrawn. Nought everywhere is the aim.
//   node scripts/churn.mjs [fill|quick|auto] <fixture.html|url> […more]
//   node scripts/churn.mjs quick workday-prompts.html --json
//   node scripts/churn.mjs fill globalcampus-acme.icims.com/jobs/93127/…/candidate   (a fixture at its site's address)
import { launch, PROFILE, until } from '../tests/e2e/harness.mjs';
import { mockAi } from '../tests/e2e/mock-ai.mjs';
import { openRecorded, churnOf, withJob } from '../tests/e2e/churn.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const rest = args.filter((a) => !a.startsWith('--'));
const mode = ['fill', 'quick', 'auto'].includes(rest[0]) ? rest.shift() : 'fill';
if (!rest.length) {
  console.error('Usage: node scripts/churn.mjs [fill|quick|auto] <fixture.html|url> […more] [--json]');
  process.exit(2);
}

const CV = [
  'Ada Lovelace',
  'Education: University of Cambridge, BSc Mathematics, 2012 - 2016',
  'Experience: Analytical Engines Inc, Senior Engineer, 2020 - present',
  '- Built a reconciliation tool in Python that checks 40,000 trades a night',
  '- Cut manual checks for the operations team from 3 hours to 20 minutes',
  'Babbage Labs, Engineer, 2016 - 2020',
  '- Wrote data quality tests for the settlement pipeline in SQL',
  '- Explained breaks to traders and engineers every morning',
  'Skills: Python, SQL, Mathematics',
];

/** A one-page CV with real text in it, as a data URL. */
async function cvPdf() {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV.forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 18, size: 11, font }));
  return `data:application/pdf;base64,${Buffer.from(await doc.save()).toString('base64')}`;
}

/** Start the run the button starts, wait for it to end, and return what its card says. */
async function run(h, page) {
  const tab = await h.tabId(page);
  if (mode === 'fill')
    await h.bg((tabId) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId, check: true }, {}), tab);
  else await h.handler(mode === 'quick' ? 'jtf:quick-start' : 'jtf:autopilot', page);
  return until(
    h.bg,
    async ([tabId, kind]) => {
      const r = await globalThis.JTFBackground.runStatus(tabId);
      if (r && r.state !== 'running' && r.kind === kind) return r;
      // Quick apply that stopped before it wrote anything has no check to report: its own card says why, once its fill
      // is over too.
      const q = kind === 'quick' ? await globalThis.JTF.store.getQuickStatus() : null;
      const over = q && q.state === 'error' && q.tabId === tabId && q.first;
      return over ? { state: 'stopped', message: q.message } : null;
    },
    [tab, mode],
    90000,
  ).catch(() => null);
}

const h = await launch();
const ai = await mockAi();
try {
  const id = await h.setProfile({ ...PROFILE, contact: { ...PROFILE.contact, schoolEmail: 'ada@student.gla.ac.uk' } });
  await h.bg(
    async ([profileId, url, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(profileId, 'resume', {
        name: 'ada_cv.pdf',
        type: 'application/pdf',
        size: url.length,
        dataUrl: url,
      });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('k');
      await store.saveKit(profileId, { minWords: 80 });
    },
    [id, await cvPdf(), ai.url],
  );
  for (const file of rest) {
    const [, host, at] = /^([\w-]+(?:\.[\w-]+)*\.[a-z]{2,3})\/(.+)$/.exec(file) || [];
    const page = host ? await openRecorded(h, at, host) : await openRecorded(h, file);
    if (mode === 'quick') await withJob(page);
    await new Promise((r) => setTimeout(r, 400));
    for (const f of page.frames())
      await f.evaluate(() => globalThis.__churn && globalThis.__churn.reset()).catch(() => {});
    const started = Date.now();
    const said = await run(h, page);
    const ms = Date.now() - started;
    // What the page does to its boxes after the run has said it's done (a slow CV parser) counts too.
    await new Promise((r) => setTimeout(r, 1500));
    const churn = await churnOf(page);
    if (json) console.log(JSON.stringify({ mode, file, ms, ...churn }));
    else {
      const { rewrites, reopens, refocuses, flicker, scrolls, turns } = churn;
      console.log(`\n${mode} ${file}: ${ms} ms, ${said ? `${said.state}: ${said.message}` : 'never finished'}`);
      console.log(
        `  rewrites ${rewrites}, reopens ${reopens}, refocuses ${refocuses}, outlines ${flicker}, scrolls ${scrolls} (${turns} back)`,
      );
      for (const [name, c] of Object.entries(churn.controls))
        if (c.rewrites || c.opens > 1 || c.outlines > 1 || c.focuses > 1)
          console.log(
            `    ${name}: ${c.rewrites} rewrites, ${c.opens} opens, ${c.focuses} focuses, ${c.outlines} outlines ` +
              c.shown.map((s) => `${s.at}ms “${s.value.slice(0, 24)}”`).join(' → '),
          );
    }
    await page.close();
  }
} finally {
  await h.close();
  await ai.close();
}
process.exit(0);
