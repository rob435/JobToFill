// Repeatable offline checks on survey-api reports. No browser, network or model.
// Compare choices by their text AND value, never by a position in a list.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadEngine } from './survey-api.mjs';
import { SURVEY_PROFILE } from './profile.mjs';
import { preparedApplicant } from './prepared-profile.mjs';

const variants = {
  reversed: (options) => options.slice().reverse(),
  rotated: (options) => [...options.slice(1), options[0]],
  placeholder: (options) => [{ text: 'Select one', value: '', disabled: true }, ...options],
  duplicates: (options) => options.flatMap((o) => [{ ...o, disabled: true }, o]),
  unavailable: (options) => options.map((o) => ({ ...o, disabled: true })),
};
const key = (d, r) =>
  JSON.stringify((r.picked || []).map((i) => JSON.stringify([d.options[i]?.text, d.options[i]?.value])).sort());

// Fisher-Yates with a deterministic xorshift32 stream per variant. A reproduction
// uses the same input file and round count, including after a failed run on CI.
function shuffled(seed) {
  let x = seed;
  return (options) => {
    const result = options.slice();
    for (let i = result.length - 1; i > 0; i--) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      const j = (x >>> 0) % (i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  };
}

export function stress(forms, { shuffles = 0, prepared = false, withFiles = false } = {}) {
  if (!Number.isSafeInteger(shuffles) || shuffles < 0 || shuffles > 1000)
    throw new Error('Use a whole number of shuffles from 0 to 1000.');
  const cases = Object.entries(variants);
  for (let i = 1; i <= shuffles; i++) cases.push(['shuffle-' + i, shuffled(0x51f15e ^ i)]);
  const { fields, decide } = loadEngine();
  if (withFiles && !prepared) throw new Error('--with-files requires --prepared.');
  const applicant = prepared
    ? preparedApplicant({ withFiles })
    : { profile: structuredClone(SURVEY_PROFILE), docs: { 'file.resume': true } };
  const profile = fields.upgradeProfile(applicant.profile);
  const stats = {
    forms: 0,
    fields: 0,
    lists: 0,
    checks: 0,
    baseline: {
      recognised: 0,
      filled: 0,
      uploads: 0,
      required: 0,
      requiredRecognised: 0,
      requiredCovered: 0,
      eligibleForDraft: 0,
    },
    differences: [],
  };
  const boards = new Map();
  forms.forEach(({ questions, location, ats, title, name: listing }, form) => {
    if (!Array.isArray(questions) || !questions.length) return;
    stats.forms++;
    stats.fields += questions.length;
    const targets = questions.flatMap((q, i) =>
      Array.isArray(q.options) && q.options.length && ['select', 'radio', 'checkboxes'].includes(q.kind) ? [i] : [],
    );
    stats.lists += targets.length;
    const run = (qs) =>
      decide.page(qs, profile, {
        consents: true,
        docs: applicant.docs,
        planOpts: { title: title || listing },
        context: { today: new Date(2026, 9, 2), jobContext: true, jobLocation: location },
      });
    const original = run(questions);
    // A proposed upload only means that the fictional candidate has the requested document.
    // No files are attached anywhere, and draft eligibility never counts as a filled field.
    const b = stats.baseline;
    // A high field count can hide a gap on almost every application. Count complete
    // sets of required questions separately, and split the rest by who can answer next.
    const name = typeof ats === 'string' && ats.trim() ? ats.trim().toLowerCase() : 'unknown';
    const board = boards.get(name) || {
      forms: 0,
      withRequirements: 0,
      allRequiredCovered: 0,
      onlyDraftsLeft: 0,
      requiresManual: 0,
      required: 0,
      covered: 0,
      draftEligible: 0,
      manual: 0,
    };
    boards.set(name, board);
    board.forms++;
    let required = 0;
    let remaining = 0;
    let needsManual = false;
    original.forEach((row, i) => {
      // A known type can still lack the applicant's answer. Count recognition separately.
      if (row.type) b.recognised++;
      if (row.action === 'fill') b.filled++;
      if (row.action === 'upload') b.uploads++;
      if (row.ai) b.eligibleForDraft++;
      if (questions[i].required) {
        if (row.type) b.requiredRecognised++;
        required++;
        board.required++;
        if (row.action === 'fill' || row.action === 'upload') {
          board.covered++;
          b.requiredCovered++;
        } else {
          remaining++;
          if (row.ai) board.draftEligible++;
          else {
            board.manual++;
            needsManual = true;
          }
        }
      }
    });
    b.required += required;
    if (required) {
      board.withRequirements++;
      if (!remaining) board.allRequiredCovered++;
      else if (needsManual) board.requiresManual++;
      else board.onlyDraftsLeft++;
    }
    if (!targets.length) return;
    for (const [variant, transform] of cases) {
      const changed = questions.slice();
      for (const i of targets) changed[i] = { ...questions[i], options: transform(questions[i].options) };
      const after = run(changed);
      for (const i of targets) {
        stats.checks++;
        const forbidden = after[i].picked?.some((n) => !changed[i].options[n] || changed[i].options[n].disabled);
        if (forbidden || (variant !== 'unavailable' && key(questions[i], original[i]) !== key(changed[i], after[i]))) {
          stats.differences.push({
            form,
            field: i,
            type: original[i].type,
            variant,
            problem: forbidden ? 'disabled choice' : 'different selection',
          });
        }
      }
    }
  });
  if (prepared) stats.scenario = withFiles ? 'prepared-with-files' : 'prepared';
  return { ...stats, byBoard: Object.fromEntries(boards) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  if (!path) throw new Error('Pass a saved survey-api report as the first argument.');
  const forms = JSON.parse(await readFile(path, 'utf8'));
  if (!Array.isArray(forms)) throw new Error('Expected the list of forms from survey-api.');
  const args = process.argv.slice(3);
  const counts = args.filter((a) => !['--prepared', '--with-files'].includes(a));
  if (counts.length > 1) throw new Error('Pass one shuffle count, optionally followed by --prepared and --with-files.');
  const result = stress(forms, {
    shuffles: Number(counts[0] ?? 0),
    prepared: args.includes('--prepared'),
    withFiles: args.includes('--with-files'),
  });
  if (!result.checks) throw new Error('The report contained no option lists to test.');
  console.log(JSON.stringify(result, null, 2));
  if (result.differences.length) process.exitCode = 1;
}
