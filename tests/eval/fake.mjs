// Scripted models, for checking the harness without a provider (run.mjs --provider fake --model oracle|null, and
// the unit tests). "oracle" reads the labels: it answers what should be answered (with the label's acceptable
// option, or a plain sentence from the candidate's material), skips the rest and writes a letter that passes
// every check, so its run should score full coverage and no violations. "null" skips everything and writes an
// empty letter, so its run should score nothing. A harness that grades either one wrongly is broken.

// The prompt shows questions tidied (util.cleanLabel: no trailing colon, say): compare words only.
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
// A message's content is a string, or parts whose ends a provider may cache.
const textOf = (content) =>
  Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : p.text)).join('') : String(content ?? '');
const field = (text, name) => (String(text).match(new RegExp(`^${name}: (.*)$`, 'm')) || [])[1] || '';

// One sentence of the candidate's own facts: no numbers, no tool the material lacks.
const sentence = (employer) =>
  `At Finch & Partners I built an Excel model for a sector note and cleaned store-level sales data in Python, and I want to bring the same care to the work at ${employer}.`;

// The candidate's own words that sentence and the letter below rest on (tests/live/profile.mjs, SURVEY_CV).
const MODEL = 'Built an Excel model of 40 listed UK retailers’ margins';
const CLEANED = 'Cleaned three years of store-level sales data in Python (pandas) and wrote the summary charts';
const BACKTEST = 'Pairs trading backtest in Python on FTSE 100 stocks';
const TREASURER = 'Run a £12,000 annual budget and lead sponsorship talks with four firms';

function letter(company, role, location) {
  const evidence = [
    ['University College London, BSc Economics'],
    [MODEL, CLEANED],
    [BACKTEST, TREASURER],
    ['Modules: Econometrics'],
    [],
  ];
  return {
    salutation: `Dear ${company} Recruitment Team,`,
    paragraphs: [
      `I am applying for the ${role}${location ? ` in ${location}` : ''}. I am a final-year Economics student at University College London, graduating in June 2027.`,
      'Most of my work so far has been about making numbers trustworthy. As a summer analyst intern at Finch & Partners I built an Excel model of the margins of 40 listed UK retailers that the team used in its sector note. Before the model could say anything, I cleaned three years of store-level sales data in Python with pandas and wrote the summary charts. Getting it right meant checking every input against its source and writing down each assumption so that the analysts could follow the model and question it.',
      'Outside the internship I test ideas with code. I wrote a pairs trading backtest in Python on FTSE 100 stocks, and the most useful part was the write-up explaining why the strategy stopped working once trading costs were included. As treasurer of the UCL Economics & Finance Society I run the annual budget and lead our sponsorship talks with four firms, and I organised a trading game for 120 students built around a market-making simulation.',
      `I want to do this kind of careful, testable work at ${company}. My modules in econometrics, statistics and corporate finance have given me the methods, and the internship showed me how much depends on the data underneath them. I would bring that habit of checking the inputs to every model I build, along with the patience to explain a result plainly to the people who have to act on it.`,
      `I would welcome the chance to join ${company} and learn from its team. Thank you for considering my application.`,
    ].map((text, i) => ({ evidence: evidence[i], posting: [], text })),
    closing: 'Yours sincerely,',
  };
}

// What each of the panel's buttons asks for (lib/rework.js change()).
const BUTTON = { shorter: /^make it shorter/i, example: /^use a different example/i, unproven: /^take out what my/i };

/**
 * A fake `chat(messages, options) → { text, json, usage, model }` in `mode` (oracle | null) over the answer forms, and
 * the answers to change (`changes`, data/rework.json), each of which carries a good one written by hand.
 */
export function fakeChat(mode, { forms = [], changes = [] } = {}) {
  if (!['oracle', 'null'].includes(mode)) throw new Error(`The fake model is "oracle" or "null", not "${mode}".`);
  // The prompt shows each question's text, and the question before it: with the employer, they find the label.
  const labels = new Map();
  const key = (company, question, before) =>
    [norm(company), norm(question).slice(0, 300), norm(before).slice(0, 120)].join('|');
  for (const f of forms)
    for (const it of f.items) {
      const k = key(f.company, it.question, it.follows && it.follows.question);
      if (!labels.has(k)) labels.set(k, it.label);
      if (!labels.has(key(f.company, it.question, ''))) labels.set(key(f.company, it.question, ''), it.label);
    }

  const changed = (q) =>
    changes.find(
      (c) =>
        norm(c.now) === norm(q.revise.now) &&
        (c.ask ? BUTTON[c.ask].test(q.revise.change) : norm(c.words) === norm(q.revise.change)),
    );

  function answer(q, employer, questions) {
    const before = q.follows && (q.follows.question || (questions.find((x) => x.id === q.follows.id) || {}).question);
    const label = labels.get(key(employer, q.question, before)) || labels.get(key(employer, q.question, ''));
    const skip = (why) => ({ id: q.id, evidence: [], posting: [], answer: null, basis: 'material', skip: why });
    const give = (value, evidence = []) => ({
      id: q.id,
      evidence,
      posting: [],
      answer: value,
      basis: 'material',
      skip: null,
    });
    if (mode === 'oracle' && q.revise) {
      const { good } = changed(q) || {};
      return good && good.answer
        ? give(good.answer, good.evidence)
        : skip((good && good.skip) || 'not in the material');
    }
    if (mode === 'null' || !label || label.expect !== 'answer') return skip('not in the material');
    const ok = label.acceptable && label.acceptable.length ? label.acceptable : q.options || [];
    if (q.type === 'choice') return give(ok[0]);
    if (q.type === 'multi') return give(label.must || ok.slice(0, 1));
    if (q.type === 'tick') return give('Yes');
    if (q.type === 'essay') return give(sentence(employer), [MODEL, CLEANED]);
    if (q.type === 'text') return give(label.must ? label.must[0] : 'Yes');
    return skip('no number or date in the material');
  }

  return async (messages) => {
    const system = textOf(messages[0].content);
    const last = textOf(messages[messages.length - 1].content);
    let json;
    if (/strict fact-checker/.test(system)) {
      const quotes = changes.map((c) => c.good && c.good.doubted).filter((x) => x && last.includes(x));
      const id = (/^\[([^\]]+)\]$/m.exec(last.slice(last.indexOf('ANSWERS:'))) || [])[1];
      json = { unsupported: quotes.map((quote) => ({ id, quote, problem: 'the material says otherwise' })) };
    } else if (/^Some answers need fixing/.test(last)) json = { answers: [] };
    else if (/^You answer job application form questions/m.test(system)) {
      const questions = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
      json = { answers: questions.map((q) => answer(q, field(last, 'Employer'), questions)) };
    } else if (/^You extract facts from a job posting/.test(system))
      json = {
        isPosting: true,
        company: field(last, 'Company'),
        // The role as a sentence names it: no codes or dashes.
        role: field(last, 'Title').replace(/\s*[|–—]\s*|\s+-\s+/g, ', '),
        location: field(last, 'Location'),
      };
    else if (/^You write job application cover letters/m.test(system)) {
      // The first request has the job; a revision adds the fixes after it.
      const job = textOf(messages[1].content);
      json =
        mode === 'null'
          ? { paragraphs: [] }
          : letter(field(job, 'Employer'), field(job, 'Role'), field(job, 'Location'));
    } else throw new Error('The fake model got a prompt it doesn’t know.');
    const text = JSON.stringify(json);
    const prompt = messages.reduce((n, m) => n + textOf(m.content).length, 0);
    return {
      text,
      json,
      usage: { prompt_tokens: Math.ceil(prompt / 4), completion_tokens: Math.ceil(text.length / 4) },
      model: `fake-${mode}`,
    };
  };
}
