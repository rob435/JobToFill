# Public application forms, 11 December 2026

The form survey found **99 readable applications with 1,982 fields** among 140 distinct direct links. All decisions were simulated locally with the [fictional survey profile](../tests/live/profile.mjs). No applications were submitted, accounts accessed or applicant details sent to the boards.

## What was checked

The starting point was 4,751 programme records from 56 public [Trackr lists](https://api.the-trackr.com/programmes?region=UK&industry=Finance&season=2027&type=summer-internships) covering the UK and US, four industries and seven programme types for 2027. Several lists were empty. The survey filtered for programmes within their listed dates, kept direct links to the three supported survey readers and deduplicated by job URL, retaining job identifiers and dropping tracking parameters.

| Board      | Direct links | Forms with questions | Fields |
| ---------- | -----------: | -------------------: | -----: |
| Greenhouse |          100 |                   69 |  1,385 |
| Ashby      |           24 |                   17 |    216 |
| Lever      |           16 |                   13 |    381 |
| Total      |          140 |                   99 |  1,982 |

The [survey readers](../tests/live/forms.mjs) used the [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html) with `questions=true`, the public form data loaded by Ashby job pages and Lever’s rendered application HTML. The [Ashby posting feed](https://developers.ashbyhq.com/docs/public-job-posting-api) and [Lever postings API](https://github.com/lever/postings-api) describe vacancies and link to their applications. The survey read questions and selectable answers from the forms themselves on those two boards.

## What changed

- [Cambridge Consultants](https://job-boards.eu.greenhouse.io/cambridgeconsultantslimited/jobs/4908214101) and [Aprio](https://jobs.lever.co/Aprio/e8131fd9-decb-49b1-8da7-f7076ac7857c) asked for the university attended or graduated from. The rules now look up the school even when the question mentions graduation. Fixed lists can use a generic “Other” for an unlisted school. A restricted option such as “Other (non-UK university)” cannot serve as a general fallback.
- [D.A. Davidson](https://jobs.lever.co/dadavidson/18eacdf7-ac6b-4111-a815-9d4afd5259e3) asked for “Present” on a current course and for the institution’s full location. [Maven](https://job-boards.greenhouse.io/mavensecuritiesholdingltd/jobs/8230037) paired the year of study with the course length. Each condition now uses the relevant course dates. When only years are known, the date logic assumes a September start and June finish.
- [Cloudflare](https://job-boards.greenhouse.io/cloudflare/jobs/8245211) offered a specific event category before the generic “Other” source. The rules now distinguish them. Current enrolment alone cannot confirm that someone will resume a course after an internship.
- [Addepar](https://job-boards.greenhouse.io/addepar1/jobs/8927507002) and [Pylon](https://jobs.ashbyhq.com/pylon-labs/fcea8b52-81f1-4b0c-b575-d7b180faec4d) offered several different affirmative relocation answers. The rules leave a choice unresolved when willingness to move cannot establish residence, timing or funding.
- [Teza](https://jobs.ashbyhq.com/teza-technologies/97aa06da-19b6-4baf-b8e4-4cd3b7f229b8) used one combined name box. Adjacent first and last name boxes are also covered by [the separate Sesame fixture](../tests/fixtures/sesame.html).
- [Ellipsis Labs](https://jobs.ashbyhq.com/ellipsislabs/02136b22-35b1-4b3d-8bef-567c3380a849) mentioned programming languages in a code exercise. The rules no longer paste a skills list into that exercise. Technical options also distinguish C, C++, C#, Java and JavaScript.

## Results and limits

Replaying the same fields with the same profile and the survey’s fixed date of 2 October 2026 changed 35 decisions. Ten previously unanswered fields gained a value, seven answers changed, nine previously filled fields were left unresolved and nine other fields changed classification or reason for remaining unanswered. The number of simulated fills moved from 1,348 to 1,349.

Those counts measure changes in rule behaviour. There was no independent accuracy label for every field. The 41 links without readable questions, indirect links, pages behind sign-in and questions revealed only by browser interaction are outside these figures. Listings expire and employers can change questions. The private benchmark corpus was unavailable for this run.

Run the [offline regression cases](../tests/unit/form-research.test.js) with `node --test tests/unit/form-research.test.js`. To sample current listings and replay the resulting file locally, use the existing survey command. Its default sampling and the live data may differ from this snapshot.

```sh
node tests/live/survey-api.mjs --region UK --industry Finance --limit 20 --out /tmp/survey.json
node tests/live/survey-api.mjs --from /tmp/survey.json --out /tmp/replay.json
```

## Second pass with altered dates, answers and options

The second pass reused the saved 99 forms offline. Three fields changed in the survey simulation compared with the first pass. For these fields, replaying the full page through `decide.page` also checked the effect of a previous selection.

- [Base Power](https://jobs.ashbyhq.com/base-power/5353ea33-57d4-46fa-9a96-e392a3f841bc) gave a summer term with fixed dates from 10 May to 20 August 2027. The earlier matcher selected it for someone who could only start on 28 June. The new matcher leaves that list unanswered. Changing the profile start to 10 May selects the summer term. A term with no fixed start still matches by season.
- Two IMC applications ([first](https://job-boards.eu.greenhouse.io/imc/jobs/4912874101), [second](https://job-boards.eu.greenhouse.io/imc/jobs/4914883101)) asked for a preferred office followed by up to two other locations. Previously London appeared twice. The page now selects London first and New York alone in the second list. At the time of this pass the survey simulation lacked the previous answer and reported these two fields as missing. The current survey includes the previous choice.

The [offline stress tests](../tests/unit/forms-stress.test.js) vary one fact at a time. They reproduce a current right to work being mistaken for a guarantee of never needing sponsorship, an on-site preference overriding an incompatible start date and an enabled consent setting accepting a candidate mailing list. They reverse choices, change controls, vary date formats and test both sides of a deadline. These variations are synthetic. They do not increase the number of observed applications.

Run both groups with `node --test tests/unit/form-research.test.js tests/unit/forms-stress.test.js`. The tests cover the matching and page decision logic. They do not exercise live submission, employer validation or all interactive widgets.

The [repeatable option checks and required-field counts](reliability.md#replay-a-public-survey-offline) use the full page rules, with a fictional CV available and acknowledgements enabled.

## Work history and screening audit

An offline replay of the same 99 forms through [the full decision path](../tests/live/stress.mjs) checked each unresolved question against the fictional profile. The input file, profile, date and settings were held constant. The earlier survey simulation above uses a different counting method.

| Measure                                | Before this audit |         After |
| -------------------------------------- | ----------------: | ------------: |
| Ordinary proposed fills                |             1,391 |         1,428 |
| Proposed CV uploads                    |                99 |            99 |
| Required fields covered out of 1,429   |     1,146 (80.2%) | 1,183 (82.8%) |
| Fields eligible for an AI draft        |               277 |           254 |
| Differences across 4,200 option checks |                 0 |             0 |

Of the 37 additional required answers, **24 were explicit “N/A” instructions on one form**. [D.A. Davidson](https://jobs.lever.co/dadavidson/18eacdf7-ac6b-4111-a815-9d4afd5259e3) asks for five jobs, with unused text boxes marked N/A. The profile has two named employers. The matcher requires a complete run of numbered jobs under the instruction in the same form and section. A populated or edited field protects its entire row. At that stage, binary controls and constrained date inputs stayed untouched. The profile also supports an optional employer phone and reason for leaving per role. Both stay out of AI questions and the preceding answer supplied as context. The survey profile has neither new detail, so neither contributed to the gain.

The other 13 answers came from university status, documented activities, internship history, office location, a graduate start date, degree names and referral sources. Examples include [Notion’s internship count](https://jobs.ashbyhq.com/notion/3fba1c39-c5cb-47d7-9ad2-1cec4d7e9d0c), [Appian’s questions about leadership and societies](https://job-boards.greenhouse.io/appian/jobs/8041237) and [Cirrus Logic’s recruitment event list](https://jobs.eu.lever.co/cirrus/8a27643f-35d8-44f2-b8f3-2318a3d26d4d). A dated internship in the profile supported a count of one. A current treasurer role in a society named for the applicant’s active university supported the two activities answers. Missing evidence leaves these questions unresolved. Applicants should check counts against their full history when the profile is incomplete.

The option checks reorder choices, introduce placeholders and disabled duplicates, and disable all choices. Passing them measures consistency. It does not independently establish accuracy or whether a live employer would accept the answers. Run the [focused regression cases](../tests/unit/employment-history.test.js) with `node --test tests/unit/employment-history.test.js`.

## Field recognition and dry runs

The [survey](../tests/live/survey-api.mjs) now uses the same full-page decisions as the [offline option checks](../tests/live/stress.mjs). The rules assigned a field type to 1,747 of 1,982 boxes, up from 1,738. With the 99 saved forms, profile, date, CV and acknowledgement setting held fixed, the rules covered **1,191 of 1,429 required fields (83.3%)**, up from 1,183. Eight required notices had their only acknowledgement in the checkbox caption. With acknowledgements off, those eight stay for review. One conditional field gained an explicit “N/A” after a “No” and one promise about class attendance was left for the applicant. The replay also corrected three location formats and separated a citizenship question from a clearance requirement.

The 840 lists produced no unexpected selections across 46,200 checks, including 50 deterministic shuffles per list. This measures consistency. The [browser regression](../tests/e2e/pagemap.test.mjs) separately checks all 12 fields in [a local form](../tests/fixtures/field-recognition.html), verifies that the preview leaves the form unchanged, and compares the actual text and selections after a fill. Neither check submits an application.

## Reusing screening answers

On 13 December 2026 we replayed the saved questions using the original [Alex Morgan profile](../tests/live/profile.mjs) and a second fictional applicant, [Sam Harper](../tests/live/prepared-profile.mjs). Both runs used the same 99 readable forms, 1,429 required fields, 2 October 2026 reference date and automatic acknowledgements. We counted proposed answers and available uploads. We ran no AI model and submitted nothing.

| Run                                               | Required fields covered | Left | Forms with every required field covered |
| ------------------------------------------------- | ----------------------: | ---: | --------------------------------------: |
| Earlier rules, Alex and CV                        |           1,191 (83.3%) |  238 |                                      21 |
| Current rules, Alex and CV                        |          1,201 (84.04%) |  228 |                                      22 |
| Current rules, Sam and CV                         |          1,287 (90.06%) |  142 |                                      43 |
| Current rules, Sam with CV, letter and transcript |          1,301 (91.04%) |  128 |                                      49 |

**Recognition and coverage are separate measures.** The rules assigned a type to 1,810 of 1,982 fields (91.32%), up from 1,747. Among required fields, the count rose from 1,272 to 1,335 of 1,429 (93.42%). For Sam with a CV, 94 required boxes had no identified type and 48 more had a type but no supported answer or available file. Both groups count as unfinished.

**Ten more required fields were covered with Alex’s unchanged profile.** These covered office attendance, the region where Alex lives and studies, an in-progress degree, notice and non-compete terms, an acknowledgement and three current-employer questions in explicitly unused rows. No previously covered required field was lost. The unused-row rule needs a complete numbered section, instructions to mark unused jobs N/A, and an untouched row. It prefers an explicit “Not applicable” choice. With only Yes and No available it answers No to “Is this your current employer?” for the unused slot.

**Sam supplied facts and preferences once for all forms.** The same CV-only replay gained 86 required answers compared with Alex. The profile includes separate GPA and UK classification values, accreditation, course and availability dates, further study plans, testing history, a second email, employer details, work preferences and writing. It holds months of experience by programming language, including explicit zeroes. Two forms each asked about six languages, so twelve fields used those entries. Sam explicitly reported taking neither the SAT nor the ACT. The rules leave absent scores blank. The two fictional profiles differ in several respects, so the 86 fields measure the effect of changing profiles as a whole.

The new settings are empty by default. The [expanded profile](../tests/live/prepared-profile.mjs) is a test fixture, with no employer-specific answer map. It was designed after examining gaps on these forms. Repeated questions and forms from the same employer count separately. This measures coverage on the sample used to improve the rules. It cannot establish accuracy on new forms or whether an employer would accept the answers.

Each scenario passed 46,200 checks on the same 840 option lists. The [replay instructions and breakdown by board](reliability.md#replay-a-public-survey-offline) explain the checks. The [screening tests](../tests/unit/screening-profile.test.js) also cover missing, conflicting and disabled choices. The [browser test](../tests/e2e/screening.test.mjs) checks that a preview leaves the [local form](../tests/fixtures/screening-profile.html) unchanged and compares its predicted answers with a fill.
