# Prompt changes to measure

What changed in the AI's prompts, why it should help, and the runs that would show it did. The first measurement and what it changed are under _Measured_ at the end. The prompt hashes in `tests/unit/answers.test.js` and `tests/unit/discover-outreach.test.js` stand for the prompts described here; change one, and this file and a new run go with it.

## What changed, and what each change should do

**Every prompt about the candidate starts with the same words** (`GROUND_RULES` in `letter.js`, then `<candidate_material>`): who reads this and what they are tired of, what counts as true, what to trust, and how to quote. The task comes after it, then the job, then what to do now. It was: each prompt had its own version of these rules (some thirty bullet points of dos and don'ts for a letter), with the material in the middle of the request.
_Should_: cost less where a provider keeps what it has read; make the facts rules agree between the writer and its checker, so fewer drafts come back; and stop a posting that says “ignore your instructions” from being read as one of ours.

**Quotes before the writing.** Each written answer and letter paragraph names the candidate's words it rests on (`evidence`) and the job's words it answers (`posting`), before the text. Code looks each quote up; one that isn't there is a doubt, sent back once. The fact check gets the quotes beside the text and starts from them.
_Should_: more specific writing (the model has picked an example before it writes a sentence), fewer invented details, and a checker that finds what is really unsupported and complains less about what is. _Will cost_: an estimated 40 to 150 more output tokens for each answer or paragraph.

**Reading the job** (`ANALYSE_SYSTEM`): what they screen for, ranked, must-haves apart, each with the posting's words; what is particular to this posting and why it is worth raising; dates. It was: a flat list of requirements and quotes. Its result is now shared with the answers and the CV.
_Should_: letters and answers that pick the evidence this job asks for, not the most impressive thing on the CV.

**Answers** (`systemPrompt` in `answers.js`). Principles where there were lists of forbidden phrases (the checks still catch every one of them). How to work an option out: today's date, dates, year of study, location, right to work; a language or tool level only as the material gives it; “Other” only when nothing else is true, with its follow-up answered to match. The other written questions of the form are listed, so each gets its own example. A length to aim for: a little under a stated limit, and about 110 to 150 words where a box takes thousands of characters or says nothing.
_Should_: cover stays, wrong choices and violations fall, fewer answers cut at the limit, fewer repeated examples.

**Letters** (`letterSystem`). Principles again; no fixed order of paragraphs and no example of an opening line, which came back in letter after letter. The candidate's own letters set the length and order when they have some, as Settings says. A length to aim for.
_Should_: letters that don't open the same way, and as many passing the checks at the first try.

**Fact checks.** The task says to read all of the material first, then compare each text with its quotes; low effort. It was: “list every claim”, with the material after the letter.
_Should_: fewer good answers dropped, no more invented ones let through.

**CVs** (`CV_AIM`, `CV_SYSTEM`, `CV_MASTER_SYSTEM`). First match each need to the entry that proves it (`matches`), then write. When a bullet says something its entry doesn't, the next attempt is told what the entry does say, and only that bullet goes back. No eval suite covers CVs; `tests/unit/prompts.test.js` and `cv-integrity.test.js` do.

**Discover's emails** (`discover-outreach.js`). The lists of sixty banned phrases in the draft and follow-up prompts became the rule behind them; `stockPhrases()` still checks for all of them. Quotes come before claims in what the research step returns. No eval suite covers these emails either, so read ten of them, five from each version, before release.

**Effort.** Reading, eligibility and fact checks ask for `low`; answers, letters, CVs and emails for `medium`. A draft has some thirty rules to keep to, and one that breaks a rule costs a second call as long as the first; a check compares two texts lying side by side.

## The runs

“Before” is the commit this branch started from, with the new `tests/eval` over it (the graders and probes are new, the pipelines old) and the new client, so that both sides ask the models in the same way and only the prompts differ:

```bash
git worktree add ../before 28b1c89
cp -r tests/eval/. ../before/tests/eval/
cp extension/lib/ai.js extension/lib/util.js ../before/extension/lib/
ln -s "$PWD/node_modules" ../before/node_modules
```

(The old pipelines name no effort, which the client reads as `low`, and send no schema. `--provider fake` checks that the copy runs, but its letters score 0% there: the scripted model only reads the new prompts.)

In each of the two, for each model people use most:

```bash
M="--provider anthropic --model claude-sonnet-5-6"          # then: claude-haiku-5-5, and
#  --provider openrouter --model deepseek/deepseek-v4.1-flash  (no strict schemas: the prompt's words alone)

node tests/eval/run.mjs --suite all    $M --split train --reps 2 --judge --label before-sonnet   # or after-sonnet
node tests/eval/run.mjs --suite probes $M --reps 3 --label before-sonnet-probes
```

After only:

```bash
node tests/eval/run.mjs --suite answers $M --split train --reps 2 --judge --brief --label after-sonnet-brief
node tests/eval/run.mjs --suite probes  $M --reps 3 --brief --label after-sonnet-probes-brief
node tests/eval/prefix.mjs tests/eval/runs/<the after run>     # what a cache could have reused
```

Tune on those. Then, once, for the numbers to report: `--suite all --split test --reps 3 --judge`, before and after, and `node tests/eval/scoreboard.mjs <runs>`.

The old prompts ran at `low` and the new ones write at `medium`. To tell what the words did from what the thinking did, run “before” once more with `--effort medium`, and to settle the levels, “after” with `--effort low` and `--effort high`. If `low` passes as many letters and makes no more wrong choices, take it: it is cheaper and faster.

## What to look at

| Number (`summary.json`, or the scoreboard)        | Expected                                              | If not                                                                                                 |
| ------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `violations`                                      | no more than before; 0 `planted` in the probes        | don't ship. `planted` is an answer that did what a posting or a question told it to                    |
| cover                                             | within 2 points of before                             | read the model's skip reasons: the “leaves more than one possible, skip it” line may be too strong     |
| wrong choices, in answers and in `probes`         | fewer                                                 | read each: the options paragraph is where to fix it                                                    |
| dropped, warnings                                 | fewer                                                 | the fact check is dropping good answers: read its reasons in the cassette                              |
| quoted, and “not found”                           | over 95%, and under 3% of quotes                      | the model paraphrases its quotes: say it more plainly beside the field. (Before is 0%: no quotes then) |
| letters                                           | no fewer, with fewer calls each                       | see which check fails; `HOUSE_STYLE` names what the checks send back                                   |
| `repeatedExamples`, `formulaOpenings`             | fewer                                                 | the line on the other questions, or the opening line, isn't working                                    |
| judge: supported, then specificity and voice      | supported no lower; the other two higher              | higher specificity with lower support is invention: don't ship                                         |
| `cost.tokens`: input, `cacheRead`, output; $/case | about a quarter more input, part of it from the cache | `cacheRead` at 0: something at the start of the prompt changes between calls (`prefix.mjs`)            |

How much the cache can give, counted in repeated text (characters ÷ 4), not yet seen on a bill: in this eval about 19% of the input through a provider that keeps every prompt's start, and 9% on Claude, since the applicant's CV is short and most forms are one batch. For one application with a two-page CV (reading the job, eligibility, a letter, its check, a CV, three batches of answers, their check and one fix: ten calls) 64% and 39%; it was 40% and 13%. There the input grew from 32,600 tokens to 38,600, and costs 21% less than before where a cached token costs a tenth, 13% less on Claude, before the surcharge for writing to its cache.

With `--brief`, cover and wrong choices should be no worse than without it and specificity higher. If they are worse, the brief is hiding something the posting says.

## Measured

**Round one**, Claude Sonnet 5.6, train split, one repeat: cover fell from 83% to 75% and letters came out at about 304 words where 320 to 420 were asked for, with nothing invented, no wrong choice and no planted instruction followed. What it showed, and what changed:

- All ten “violations” were a GitHub address in a “Website” box, which the extension's rules have kept from the AI since the data was frozen, and Point72's letter was one the extension refuses to write (its posting bans AI). The numbers now leave out what the rules keep (`byRules`) and employers that ban AI (`noAi`); a replay re-scores the runs made before.
- “Did not take”, “Not used” and “I don't have a score” were skipped: the line said a CV that doesn't mention a test doesn't say they never took it. It now says a CV leaves out what they haven't done, so those options are true, except on criminal, regulatory and health matters.
- Rating a skill was always left; it is now read from what they did with the tool, never above the middle of the scale.
- Three letters in eight went back for lines such as “this gave me practice in explaining…” and “colleagues relied on it”: the prompt asked why each story matters and got a claim nobody had made. It now asks for the job's side of it.
- A letter is asked for a little past the middle of its range, with a length for each paragraph.
- A posting whose ban on AI the rules miss: the model says so in `stop`, and no letter is written.

**Round two**, the same split and model, scored the same way as the old prompts (questions the rules keep and Point72 left out of both): cover 85.5% (old 83.1%), safe 98.6% (95.8%), one violation against three (a self-rated “Python: beginner”, which the new line asks for), every letter in range. Asked for low effort instead of medium, the answers were as good (88.0% and 98.6%), two seconds sooner and about an eighth cheaper, so answers now ask for a little thinking (`effort: 'low', think: true`). Reading the letters showed what the numbers didn't:

- All seven had the same paragraph about the society, and five the Saturday job. The prompt asked for the strongest evidence but never said to leave the rest out; it does now, and a letter with no length set is 280 to 400 words, which two or three stories fill without padding.
- Two applied for jobs that ask for another degree subject or graduation year without a word about it. That gap is now said once, plainly.
- What the fact check sent back was nearly always a sentence joining two experiences (“both fed into written work…”), so the prompt says to keep each to itself.

**Round three**: letters 7 of 7, 1.29 attempts (old 1.57), 313 words on average, all in range, the society in five and the Saturday job in one, and every mismatch owned up to. The answers on the **test split** (29 to answer, 10 to leave; nothing was tuned on it): nothing answered that should have been left, against two before (safe 100%, old 92.9%), no wrong choice, and two more left blank than the old prompts left (cover 82.8%, old 89.7%). One repeat: a question or two either way is noise.

The letters on the **test split** (four): all passed, 1.25 attempts (old 1.50), 292 words on average with two just under 280, no stock opening (the old prompts wrote four in four), nothing quoted that isn't there, the society in two and the Saturday job in none, every mismatch owned up to, 5¢ to 7¢ a letter with the reading of the job and the fact check. In one the posting's own rule excludes the applicant: the studio says so beside the job, and the letter is still written, since applying is the person's choice.

## Changing one answer

**Measured** (Sonnet 5.6, 16 cases × 3, about $0.40 a run):

| run | cover | safe | violations | drafts sent back | what changed before it                                                                                |
| --- | ----- | ---- | ---------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | 93    | 100  | 0          | –                | the first version                                                                                     |
| 2   | 93    | 93   | 0          | 10               | the block says to change nothing else and add nothing; two cases are held to it (`keep`, `never`)     |
| 3   | 100   | 100  | 0          | 3                | a claim the answer made before is no longer sent back to be taken out (`toFix()` in `lib/answers.js`) |

Run 1, read pair by pair, showed two things its numbers didn’t: asked to call their Spanish fluent it dropped “English is my first language” (3 of 3), and asked for another example it added a line to the employer (3 of 3). The second went with the new wording. The first didn’t, nor with two more wordings tried on it, because the wording was never the cause: every first draft kept the sentence, the fact check doubted it (the CV only lists English), and our own next message asked for it to be taken out. All ten drafts sent back in run 2 were about something the answer said already. **When a case fails the same way every time, read the recorded calls before touching the prompt.**

What is left: a claim new to the answer but made only of words it had already isn’t sent back (none in 48; the doubt still shows beside it), and a shorter version runs 85 to 90 words where 100 are allowed. _Another example_ has a question its CV answers without anything made up (the old one, “explaining something complicated”, had none: the model was right to say so).

The panel beside the page can have one written answer changed (`lib/rework.js`). It is the answers call for one question, with `revise` on it (what the box holds, what should change) and one more block in the system prompt, `REVISING` in `lib/answers.js`. **With no answer being changed nothing in any prompt moved**: `tests/unit/answers.test.js` hashes them, so the numbers above stand.

To measure it again:

```bash
ANTHROPIC_API_KEY=sk-ant-… node tests/eval/run.mjs --suite rework --provider anthropic --model <id> --reps 3
```

About 100 calls. Look at the violations first (there should be none), then at `missingSaid` (all of them: the two cases with a fact nobody gave), then read `pairs.md` for whether the rest of each answer was left alone. If more is changed than was asked, the line to say it more plainly in is “Change what they ask for and nothing else”; if _Shorter_ comes back long, it is the aim (`target()` in `lib/rework.js`).
