# Reliability checks

A successful fill means the page kept the intended answer. Some forms only reveal errors after the next step. Check the employer's final review screen before you submit.

## Run the failure cases locally

With the development dependencies and Playwright Chromium installed, run `npm run test:resilience`. It exercises the real extension in a temporary browser profile along with the rules and storage code. The fixtures use fictional applicants. No employer account, model key or live form is needed. These files also run as part of the existing unit and Chromium CI jobs. The Firefox job runs the compatible browser cases.

| Risk                                           | What the checks look for                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A site changes the form during a fill          | A different item at the same position, an item reusing a label with a new value, or a disabled row must never receive the old selection. An equivalent replacement can still be selected.              |
| A site shortens an email or profile link       | A contact value has to fit and survive a read back. A shortened address needs attention.                                                                                                               |
| Another job opens in the same tab              | Different posting IDs in paths, queries and hash routes keep the application log, saved answers and attachments separate. Two profiles with the same display name remain distinct.                     |
| An applicant changes an answer                 | A manual correction survives verification and Undo. A late draft cannot replace an edited letter. Old question tokens expire after use or Undo.                                                        |
| A provider responds late or contradicts itself | The affected answer is withheld. A malformed fact check cannot count as approval. Rewritten claims get checked again.                                                                                  |
| A tracker fails or duplicates an advert        | Saved listings remain available, incomplete coverage is labelled and a later refresh preserves the shortlist.                                                                                          |
| Two extension contexts save together           | The browser test adds 12 applications from a tab and 12 from the background, then checks for 24 distinct IDs. Another test fails the first profile save and changes a second field during the retry.   |
| A restore file is damaged                      | Empty profile sets, inconsistent IDs, malformed sections and unsupported backup versions are rejected before the first storage write. An incomplete ordering can be rebuilt from the profiles present. |

### Repeat a specific failure

- [Application identity](../tests/unit/tab-jobs.test.js) starts 20 concurrent lookups for the same posting and checks that only one read occurs. It also finishes a lookup after a tab changes jobs, returns to the original job, closes or changes profile.
- [Application in the browser](../tests/e2e/application-context.test.mjs) changes permission and profile state while an answer is being written or read from memory. It checks the actual form values, including a partly populated work history section.
- [Concurrent changes](../tests/e2e/storage-resilience.test.mjs) move a job while the user edits its phone number. The number and keyboard focus must follow the same employer. The [Studio close test](../tests/e2e/letter.test.mjs) checks the text extracted from the regenerated PDF.
- [CV integrity](../tests/unit/cv-integrity.test.js) checks 400 seeded proposals, including edits that move a real number to another employer. A PDF with poorly separated roles or an ambiguous paraphrase still needs a human check.
- [Directory loading](../tests/e2e/discovery-loading.test.mjs) holds one source open while the user takes the results from other sources. Releasing that request later must leave the displayed results unchanged.

For the full checks, run `npm run test:unit`, `npm run test:e2e`, `npm run test:firefox` and `npm run lint`. The [development guide](development.md) covers browser setup. Tests using the fake model check the writing pipeline against scripted replies. They cannot measure the quality of a live model or the likelihood of receiving an interview.

## Replay a public survey offline

Use a JSON report produced by the [public form survey](development.md#surveying-live-application-forms). The command below only reads the local file.

```sh
node tests/live/stress.mjs /path/to/survey.json
# Repeat with 50 additional seeded orderings of each list.
node tests/live/stress.mjs /path/to/survey.json 50
```

The [replay](../tests/live/stress.mjs) uses the fictional survey profile and a fixed date of 2 October 2026. It runs whole pages through the decision engine. It reverses each list, rotates it, inserts a disabled prompt, adds disabled duplicates, and finally disables every option. The first four runs compare the chosen labels and values irrespective of their position. Every run checks for a disabled choice. The command exits unsuccessfully if it finds a difference or has no lists to test. The report gives zero-based form and field positions so you can inspect the original without copying personal answers into logs.

On 11 December 2026 the [saved sample](form-research.md) had 840 such lists across 99 forms. The first run flagged 29 of 4,200 checks, including 14 disabled choices. After correcting disabled choices and a referral source that depended on list order, the same checks flagged zero. A further 50 deterministic shuffles per list brought the total to 46,200 checks with zero differences. This measures consistency. A consistently wrong answer can still pass, so specific examples with known answers live in the [screening tests](../tests/unit/forms-stress.test.js). A list with two equally good choices can also legitimately change order and deserves review.

## How much of a form did the rules handle?

For the same 99 applications, the replay counted what the full page rules would do before changing the lists. The fictional profile had a CV available, acknowledgements switched on and no model. It had no letter or transcript. Uploads here mean a matching file was available. The test never sends a file.

| Measure                                                            |                 Result |
| ------------------------------------------------------------------ | ---------------------: |
| All fields in readable forms                                       |                  1,982 |
| Text and choices answered by rules                                 |                  1,428 |
| Proposed CV uploads                                                |                     99 |
| Required fields covered, including proposed uploads                | 1,183 of 1,429 (82.8%) |
| Required fields left for review or a draft                         |                    246 |
| Fields eligible for a draft across required and optional questions |                    254 |

The [work history and screening audit](form-research.md#work-history-and-screening-audit) added 37 required answers. One employer’s instructions for unused jobs account for 24 of them. Across the 99 forms, 174 remaining required questions were eligible for drafting and 72 were left for the applicant. The latter include requests for files the fictional profile lacks, incompatible grade scales, salary questions and references.

### Forms with all required questions covered

A form counts as covered only if every recorded required field has an answer or a proposed upload. “Drafts left” means every gap is eligible for a draft. The model could decline or fail to answer it. “Manual input” includes any form with at least one required field that needs the applicant. Unreadable pages and forms without recorded requirements are excluded.

| Board      | Forms | Required fields covered | All covered | Only drafts left | Manual input |
| ---------- | ----: | ----------------------: | ----------: | ---------------: | -----------: |
| Greenhouse |    69 |              857 of 993 |          16 |               23 |           30 |
| Ashby      |    17 |              143 of 180 |           4 |                7 |            6 |
| Lever      |    13 |              183 of 256 |           1 |                8 |            4 |
| Total      |    99 |          1,183 of 1,429 |          21 |               38 |           40 |

Running the same measurement on the source from before this audit also gave 21 forms with all required fields covered. The extra 37 fills reduced the work left on partly filled applications. They included seven more fields on Greenhouse, one on Ashby and 29 on Lever.

The [simpler survey](form-research.md) reports a different count. It treats all files and acknowledgements separately and resolves questions without all the preceding selections. Before this work history audit that survey returned 1,346 filled fields, down from 1,349 after the first pass. The three differences were the incompatible summer start and the two follow-up office lists described in the survey. Neither method measures employer acceptance, form completion or interview outcomes.

## What can still change

A recruiter can change the wording, render a question only after sign-in or reject a value on the server. An application with no stable identifier may need a fresh check. When an address, question or instruction changes during drafting, an answer can be left empty until you fill again. The extension leaves final submission to you. The [listing research](jobs-research.md) records what was available on the day of the survey and which requests could not be confirmed.
