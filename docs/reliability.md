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
# Run the same questions for the second fictional applicant with a CV.
node tests/live/stress.mjs /path/to/survey.json 50 --prepared
# Also make a cover letter and transcript available to that applicant.
node tests/live/stress.mjs /path/to/survey.json 50 --prepared --with-files
```

The [replay](../tests/live/stress.mjs) uses the fictional survey profile and a fixed date of 2 October 2026. It runs whole pages through the decision engine. It reverses each list, rotates it, inserts a disabled prompt, adds disabled duplicates, and finally disables every option. The first four runs compare the chosen labels and values irrespective of their position. Every run checks for a disabled choice. The command exits unsuccessfully if it finds a difference or has no lists to test. The report gives zero-based form and field positions so you can inspect the original without copying personal answers into logs.

On 11 December 2026 the [saved sample](form-research.md) had 840 such lists across 99 forms. The first run flagged 29 of 4,200 checks, including 14 disabled choices. After correcting disabled choices and a referral source that depended on list order, the same checks flagged zero. A further 50 deterministic shuffles per list brought the total to 46,200 checks with zero differences. This measures consistency. A consistently wrong answer can still pass, so specific examples with known answers live in the [screening tests](../tests/unit/forms-stress.test.js). A list with two equally good choices can also legitimately change order and deserves review.

## How much of a form did the rules handle?

The [13 December replay](form-research.md#reusing-screening-answers) held all 1,429 required fields on the same 99 readable applications fixed. The 41 links that yielded no questions remain outside the sample. Each run used the posting title and location, the same date and automatic acknowledgements. An answer counts only when the rules propose a value or the applicant has the requested file. No model ran and no file or application was sent.

| Measure                                         | Original profile, CV | Expanded profile, CV | Expanded profile, CV, letter and transcript |
| ----------------------------------------------- | -------------------: | -------------------: | ------------------------------------------: |
| Required fields covered                         |       1,201 (84.04%) |       1,287 (90.06%) |                              1,301 (91.04%) |
| Required fields left                            |                  228 |                  142 |                                         128 |
| Of those, possible drafts                       |                  112 |                   97 |                                          97 |
| Of those, manual input                          |                  116 |                   45 |                                          31 |
| Text and choice answers across all 1,982 fields |                1,446 |                1,533 |                                       1,533 |
| Proposed uploads across all fields              |                   99 |                   99 |                                         162 |

Compared with the [earlier 1,191 required answers](form-research.md#field-recognition-and-dry-runs), the original applicant gained ten from the rules. Switching to the second applicant with more complete information added 86. Making two more documents available covered another 14 required fields. A possible draft can still be withheld, declined or incorrect. It contributes nothing to coverage.

### Forms with all required questions covered

A form counts as covered only when every recorded required field has an answer or a proposed upload. “Only drafts left” means every remaining required field was eligible for drafting. “Manual input” includes any form with at least one gap that requires the applicant.

| Applicant and files                 | Forms | All covered | Only drafts left | Manual input |
| ----------------------------------- | ----: | ----------: | ---------------: | -----------: |
| Original, CV                        |    99 |          22 |               18 |           59 |
| Expanded, CV                        |    99 |          43 |               28 |           28 |
| Expanded, CV, letter and transcript |    99 |          49 |               32 |           18 |

The gains varied across the three boards. Each cell below counts covered required fields for that board.

| Board      | Forms | Required | Original, CV | Expanded, CV | Expanded, all three files |
| ---------- | ----: | -------: | -----------: | -----------: | ------------------------: |
| Greenhouse |    69 |      993 |          861 |          929 |                       941 |
| Ashby      |    17 |      180 |          144 |          153 |                       154 |
| Lever      |    13 |      256 |          196 |          205 |                       206 |

The [survey report](form-research.md) has a separate default view. It counts file slots separately and leaves acknowledgements for review. For the original applicant this gives 1,387 proposed answers, 162 file slots and 60 acknowledgements.

## What can still change

A recruiter can change the wording, render a question only after sign-in or reject a value on the server. An application with no stable identifier may need a fresh check. When an address, question or instruction changes during drafting, an answer can be left empty until you fill again. The extension leaves final submission to you. The [listing research](jobs-research.md) records what was available on the day of the survey and which requests could not be confirmed.
