# Using JobToFill

The buttons and shortcuts, a typical application from start to finish, and setting up the AI. The [README](../README.md) has the short version.

## Buttons and shortcuts

| Do this                                                    | How                                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Fill the page                                              | **Alt+Shift+F**, the toolbar button → _Fill this page_, or right-click → _Fill this page_           |
| Fill it, then check it                                     | Toolbar → _Fill this page_: once the AI has answered, it puts right what the page still wants       |
| Go through every step for you                              | Toolbar → _Apply for me_: letter, CV, every step’s _Next_, fixes; stops before _Submit_             |
| See every question beside the form                         | **Alt+Shift+K**, or toolbar → _Open beside the page_                                                |
| Check it before you send it                                | **Alt+Shift+K** on the last step: _Last look_ says what looks wrong                                 |
| Open the popup                                             | **Alt+Shift+J**, or click the toolbar button                                                        |
| See what was detected                                      | Toolbar → _Show detected fields_                                                                    |
| See the page as JobToFill does                             | Toolbar → _Page map_: every field, what it’s taken for, missing or hidden; click a line to go to it |
| Save answers you typed                                     | Toolbar → _Learn from this page_                                                                    |
| Insert one value                                           | Right-click a box → _Insert from profile_                                                           |
| New password on a sign-up form                             | Right-click the password box → _Generate strong password_ (or just fill the page)                   |
| Get several applications ready                             | _Find jobs_ › _Shortlist_: tick them, then _Get these ready_                                        |
| Get one ready while you do something else                  | Toolbar → _Get this ready for later_: it fills when you come back to its tab                        |
| Undo a fill                                                | _Undo_ in the popup or in the on-page toast: every fill since the last Undo, the AI’s answers too   |
| Letter, CV and form in one go                              | Toolbar → _Fill + letter & CV_ (see the result later under _Last quick apply_)                      |
| Write a cover letter                                       | Toolbar → _Write cover letter_ on the application page (set up a key under _Cover letters & AI_)    |
| Answer the questions left                                  | Automatic with an AI key; or the popup’s _Answer them with AI_                                      |
| Let the AI answer diversity, legal, health or ID questions | Settings › _Cover letters & AI_ › _Questions the AI may also answer_ (all off by default)           |
| Emailed sign-in codes                                      | Automatic once your inbox is connected under _Email codes_; or right-click the box                  |
| Sign in / create an account                                | Fill the portal’s sign-in or sign-up page: it clicks _Sign in_ / _Create account_ for you           |

To change a shortcut, open `chrome://extensions/shortcuts` in Chromium browsers, or in Firefox go to `about:addons`, click ⚙, then **Manage Extension Shortcuts**. The settings page links there too.

## Find a role

1. Open _Find jobs_ and press _Load listings_. Choose sources on the left. Try searching for “C++ London” or “AI UK”. A location in your profile moves matches up the list.
2. Check deadlines, locations and the employer’s domain. On supported boards, _Check advert_ shows the skills in common and an example from your profile where available. A line about sponsorship may describe a restriction. Read the wording.
3. Press _Save_ to add a role to your shortlist. Open the job title for the employer’s instructions. The page opens on your shortlist next time, nearest deadline first. If you already filled a role’s form, untick _Hide roles in Applications_ to see it among the results again.
4. For smaller companies, use _Discover internships_ › _Find firms_ › _Explore tech firms_. Choose _Outside the registry_ and press _Check 10 YC boards_. The [directory guide](discovery-research.md) explains what a match means.

In Find jobs, _Stop and show available roles_ keeps the sources that have already loaded. In Discover, _Use available lists now_ lets you read the current results. Discover flags incomplete coverage. Once the new lists arrive, search again to use them. A company missing from the lists may still advertise elsewhere.

## A typical application

1. **Start from the job’s posting** and click its _Apply_ button. JobToFill remembers the posting, so the cover letter and the AI answers are written for the real job. If you applied to it before, the toolbar button says _Sent_, and a fill asks first and fills nothing: carry on, or don’t.
2. **Sign in or create the account.** Press **Alt+Shift+F** on the portal’s sign-in or sign-up page. JobToFill signs in with the login it saved for that employer, or your default password, and only creates an account when neither works and nothing shows you have one; it types in the code the site emails you. Sign in by hand and it asks whether to remember it. If a CAPTCHA appears, solve it: JobToFill carries on once you have.
3. **Fill the application.** Press **Alt+Shift+F** again. Your CV goes into the upload first, then your contact details, education, work history and screening answers. With an AI key, the questions left empty are answered in the same go and outlined in dashed orange. (_Fill + letter & CV_ in the popup does all this, plus the cover letter and a tailored CV. You can start it in several tabs: three are written at a time.) If a CV can’t be tailored, its box is left for you with _Try again_ and _Attach my usual CV_: your usual CV never goes in without a word. From the popup, _Fill this page_ also checks the page once the AI has answered: a required box still empty, or one the site turned down (“Phone Number must contain only numbers”), is put right where JobToFill can, and the popup lists what’s left for you and why.
4. **Read what it says.** Press **Alt+Shift+K** to keep the whole form in a list beside the page: what needs you is on top, then what the AI wrote, and pressing a row shows its box. The summary on the page and the popup list what was filled, what’s _Missing from your profile_, where there was _No matching option_, and anything outlined in red to _Check_. Type those in yourself, or right-click the box › _Insert from profile_.
5. **Next step.** On an application in steps (Workday’s _My Information_, _My Experience_, _Application Questions_…), click the step’s _Next_ and press **Alt+Shift+F** again, or let JobToFill do it: Settings › _Settings_ › “Move through multi-step applications for me”. It always stops before the step that submits.

   **Or let it do the whole application:** Toolbar → _Apply for me_. It writes the cover letter and tailors your CV, fills each step (questions the page draws only once you scroll to them included), has the AI answer what’s left, and presses the step’s own _Next_. When the site turns the step down, it reads what the site says beside each field, puts those fields right (your phone number as digits only, a date as MM/YYYY, a longer answer) and presses again, up to three times a step. It stops at the step that submits (“Ready to submit (step 5 of 5)…”) and never presses _Submit_. It also stops, and says why, at anything that’s yours: a CAPTCHA, a question it doesn’t answer for you, something you typed yourself that the site turned down. A fact check never stops it: the letter and tailored CV always go in, and what the checks doubt is listed at the end for you to read. The popup shows where it is, with _Stop_.

6. **Take a last look.** On the last step, **Alt+Shift+K** shows what looks wrong first: another employer’s name in “Why do you want to work here?”, a university the site’s list got wrong, 142 words where it asks for 100. _Change it to …_ puts one right, _It’s right_ leaves it, and _Read it through_ sets out the whole application to read once. It looks only at what it can check, so read your own words too.
7. **Submit it yourself**, once you’ve read every answer. When the page says it was sent, _Applications_ marks it _Applied_. If it couldn’t tell, that row asks you: press _I sent it_ or _No_. One never sent moves to _Old attempts_ after two weeks.
8. **Teach it.** If you typed answers JobToFill didn’t know, Toolbar → _Learn from this page_ saves them for next time.

If the form changes while an answer is being written, check the current question and press _Fill_ again. _Undo_ cancels pending answers for the page. It keeps ordinary text and selections you corrected after filling. If a field was flagged because a site shortened an address or link, check the full value before continuing.

### Ten in one evening

1. In _Find jobs_, save the roles you like to your shortlist.
2. On the shortlist, tick the ones to apply to and press _Get these ready_. Each page opens in a tab behind, and its cover letter and CV are written.
3. Do something else meanwhile. Nothing is filled in yet, and nothing is sent.
4. Open _Applications_. _Tonight_, at the top, lists them: what is under way, and what needs you.
5. Press _Fill them one after another_, and leave that window in view. Or open each tab yourself: its form is filled when you do.
6. Go down _Needs you_: sign in, tick what the site asks you to agree to, or add what your profile lacks.
7. Go down _Read and send_: read each application, then press its _Submit_ yourself.
8. One you sent leaves the list. × takes any other off, and leaves its tab open.

### When an application changes

_Applications_ (toolbar button) shows what each one needs next, with its day: “Do the coding test: due Friday 23:59”.

- With _Follow my applications in my inbox_ ticked, the day and the link come from the employer’s email. Press _Open the test_, _Add to calendar_ (it downloads a file your calendar opens), then _Done_ once you’ve done it.
- “Two dates in the email: which is it?”: press the right one, or _Neither_ and type it.
- Without your inbox, or when an email gave no date: _More_ › _Set a date_. Choose test, interview or closing date, type the day (and the time, if there is one) and press Enter. Yours is kept over any email’s.
- “Send it: closes tomorrow” is a form you filled and haven’t sent.

If you switch jobs or profiles, edit your profile or revoke an AI permission during drafting, an answer can be left out. Check the intended profile and application, then press _Fill_ again. Your saved Studio drafts are still available. When you explicitly choose a different destination for a letter, the confirmation covers only that page.

To see what you told an employer, open _Applications_ and press _What you sent_ under the role: your answers, the letter and the job's description, as they were when you sent them. JobToFill asks once whether to keep these copies; _Keep a copy of what I send_, under Settings › _Application log_, changes your mind. If you send it again, the copy still has what you sent first, with what was different the second time under it. _What's in it so far_ means nothing has said it was sent: press _I sent it_ if it was.

On forms with more work history boxes than you have jobs, the extension checks the employer’s instructions. It can write “N/A” in required text fields for unused numbered jobs if the employer explicitly requests that answer. A partly completed row is left alone. Check the order and dates before submitting.

## Setting up AI (optional)

Without an AI key, JobToFill fills from your profile alone. With one, it also answers the questions the rules leave empty, writes cover letters and tailors your CV, and Discover can ask it for more firms, read a careers page and draft the email to send. You pay your provider directly; JobToFill has no account or server of its own.

| Provider                                   | Models and what a letter costs                                                                                                                                                           | Get a key                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Claude** (Anthropic; the default)        | Sonnet 5.6, the one to start with (about 6¢ a letter); Opus 5.6, more careful (about 15¢); Haiku 5.5, the quickest and cheapest (well under 1¢); Fable 5.2, the most capable (about 30¢) | [platform.claude.com](https://platform.claude.com/settings/keys) |
| **OpenRouter**                             | DeepSeek V4.1 Flash by default, under 1¢ a letter, or the same Claude models                                                                                                             | [openrouter.ai](https://openrouter.ai/settings/keys)             |
| **DeepSeek** (DeepSeek’s own API)          | V4.1 Flash (under 1¢ a letter) or V4 Pro, more careful (1¢ to 3¢)                                                                                                                        | [platform.deepseek.com](https://platform.deepseek.com/api_keys)  |
| **Other** (any OpenAI-compatible provider) | Any model it offers, at the API address you give                                                                                                                                         | Your provider’s site                                             |

1. Get an API key from one of the providers above.
2. Open Settings › _Cover letters & AI_ › _AI model_. Choose the _Provider_, paste the key into _API key_ and pick a _Model_: the list shows each provider’s suggested models with what each is good for, and “Another model…” takes any id the provider offers.
3. Click **Test connection**. It says whether the key and the model work, and what to put right when they don’t. In Firefox, JobToFill asks your permission once before anything goes to the provider.
4. That’s it. “Answer new questions with AI when I fill a page” is on by default, so your next fill answers what the rules leave empty, and _Write cover letter_ in the popup works.

**What the AI is used for.** Answers to the questions a fill leaves empty, cover letters, tailored CVs, a second look when JobToFill isn’t sure it found the right job, and, in Discover, _Ask the AI for more ideas_, _Ask the AI to read the page_ and _Draft an email_ (Discover can use a model of its own: _AI model for this page_). What each of these sends is listed under [Privacy and security](privacy.md).

**Make it sound like you.** In _Cover letters & AI_ › _Your voice_, choose _Use warm and direct_. Add a short explanation of something you built as you would tell a friend. Check the style preview before writing.

**Give it more to write about.** Your CV is one page. Settings › _Your story_ takes the rest: projects with their numbers, achievements, why you want this kind of work, two or three moments that show how you work, and life outside work. Letters, tailored CVs, Discover emails and answers all draw on it, and with two or three moments to choose from, a form that asks five questions doesn’t get the same story five times.

**Check what each answer rests on.** Under a written answer in the popup are the words of yours it rests on. If they aren’t the ones you would have picked, change the answer on the page, or in the panel beside it (JobToFill remembers your version, not the AI’s); if something is missing, add it to _Your story_ for the next form.

**Have one answer said differently.** Open the panel beside the page (Alt+Shift+K), press the question, then _Change it here_: _Shorter_, _Another example_, or say what should change (“less formal, and use the hackathon instead”). You see the new version before anything goes in the form.

**Help it answer.** Settings › _Cover letters & AI_ › _Answer guidance_ holds facts and rules the AI may rely on for questions your CV doesn’t settle (“I have no criminal convictions and no regulatory history.”), and Settings › _Skills & writing_ › _Extra details_ anything else an application might ask. Diversity questions, declarations and ID numbers are held back from the AI, and legal and health questions until you’ve written answer guidance, unless you switch them on under _Questions the AI may also answer_ (see the [settings reference](settings.md)).

**More than one provider.** Each provider keeps its own key and model, so you can switch back and forth. With keys for more than one, another takes over when the one you chose is out of credit, rate-limited or down (Claude first; you can switch that off).

**What a letter costs** is an estimate: about 10,000 tokens read and 3,000 written over its steps, plus what the model thinks before it writes, which is billed too. JobToFill keeps its instructions and your material in Claude’s prompt cache between the steps of a letter or a page of answers, so the repeated part costs a tenth as much or less. The letter studio and the popup show what each run really cost, where the provider says.

**Fast mode.** Fable 5.2 has a **fast mode** (Settings › _Cover letters & AI_ › _Fast mode_, on Anthropic’s own API): up to 2.5× as fast for twice the price; if your key can’t use it yet, Claude writes at its usual speed and _Test connection_ says so.

**How long Anthropic keeps it.** Opus 5.6 and Fable 5.2 are only offered to accounts that let Anthropic keep what they’re sent for 30 days; it keeps nothing of what the other models are sent by default (see [Privacy and security](privacy.md)).
