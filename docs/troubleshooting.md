# Troubleshooting

What to do when something doesn’t work, and what JobToFill can’t do yet.

## Nothing happens when I press Alt+Shift+F

- Open the toolbar popup and click _Fill this page_ instead: it says what’s wrong.
- **“Allow JobToFill on websites”** in the popup or on the settings page: click **Allow**. Firefox asks for site access separately from the install, and Chromium browsers ask again if you limited JobToFill’s site access in its details.
- **“JobToFill can’t run on this page”**: browser pages (`chrome://`, `about:`) and the extension stores are off-limits to every extension.
- **The shortcut is taken.** If another extension or the browser already uses Alt+Shift+F, Settings › _Settings_ › _Keyboard shortcut_ may show “not set”. Pick another one: _change shortcut_ opens the browser’s shortcut settings. The toolbar button and right-click › _Fill this page_ work whatever the shortcut.

## Nothing happens when I press Alt+Shift+K

- Use the toolbar button → _Open beside the page_, or right-click the page → _Open JobToFill beside the page_.
- **The shortcut is taken or not set.** Open `chrome://extensions/shortcuts` (in Firefox: `about:addons`, ⚙, **Manage Extension Shortcuts**) and set _Open JobToFill beside the page_ there. A browser keeps no shortcut for an extension when another one already has the same keys.

## The panel beside the page is empty

- **“No form found on this page”**: the form may only be drawn after a button (“Apply”, “Apply manually”). Press that, and the panel lists it by itself; _Read it again_ looks once more.
- **“JobToFill can’t work on this page”**: browser pages (`chrome://`, `about:`) and the extension stores are off-limits to every extension.
- **Only _Read this page_**: the panel is on a tab you haven't asked it to read. Press the button: it lists the questions, and fills and sends nothing.
- **“Two parts of this page couldn’t be read”**: a frame on the page is closed to extensions. What is in it isn't listed, so check that part on the page itself.
- **“JobToFill was updated. Reopen this panel.”**: close the panel and open it again. Reload the application too if _Fill this page_ then does nothing.
- A box is missing from the list: _Show the page map_, at the bottom, has every control on the page, hidden ones included, and why each was left out.

## Last look says something is wrong and it isn’t

- Press _It’s right_: it is gone for this application, unless you change the answer. _Undo_ brings it back.
- **“Your profile says …”**: _Last look_ sets the form against your profile. If the profile is the one that is wrong, correct it on the settings page.
- **“This application is to …”** with the wrong employer: JobToFill read the wrong name off the page. Tell us with a snapshot, as below.
- **“You applied to …”** when you didn’t: the log has that application as sent. Correct it on the _Applications_ page.
- **It named a firm you meant to name**: it knows only the firms in your application log and your saved letters, and speaks up when one is where you say why you want this job.
- **“JobToFill doesn’t know whose application this is”**: the page’s title, its address and the job’s posting don’t name the employer, so it says nothing of other firms’ names or files. Check those yourself on this one.
- **“Step 1 wasn’t seen”**: JobToFill wasn’t open on that step, so what is on it wasn’t checked. Go back to it on the page and it is read.
- Wrong all the same? _Save a snapshot for a bug report_ at the bottom of the popup, and say in the issue what _Last look_ said.

## There’s no copy of an application

- **Nothing under the role**: copies are made from the day you press _Keep copies_ (or switch on _Keep a copy of what I send_, under Settings › _Application log_), so an application sent before that has none. Nor has one JobToFill filled nothing in, or one filled while _Keep an application log_ was off.
- **It says _What’s in it so far_**: no page or email said it was sent. If it was, press _I sent it_.
- **An answer isn’t in it**: diversity, health, legal and ID answers, declarations, your street address and your date of birth never are; the copy says how many it left out. A page is read when you leave it with its own button or for another page, so what you typed on one and then closed with its tab may not be in it.
- **The job’s description isn’t in it**: JobToFill keeps the one it had read, to answer a question with AI or write the letter, and fetches nothing for the copy.

## A field is wrong or left empty

- Toolbar → _Show detected fields_ labels every field: green means ready, amber means your profile lacks it, grey means JobToFill doesn’t know the question. Toolbar → _Page map_ lists every field with what it was taken for: “✗ no value” means your profile has no answer, “(none: for AI)” that no rule knows the question. A box JobToFill left alone is on it too, under _Hidden_ or _Left alone_, with why.
- A field that already had a value is left alone unless _Overwrite fields that already have a value_ is on.
- A form that reads your CV itself fills boxes before JobToFill does. On iCIMS, where the page reloads to read it, what it read gives way to your profile; extra entries it made (a second and third under _Education_ for one degree) are left for you, and the toast names them: check what they hold, or remove them.
- Fill the gap once: right-click the box › _Insert from profile_, or type the answer and click _Learn from this page_ to keep it. For a question that differs on every site, add a rule under Settings › _Custom answers_ (“why do you want to work” → your answer).
- Still wrong? Click _Save a snapshot for a bug report_ at the bottom of the popup and attach the file to a [“A form fills wrongly” issue](https://github.com/rob435/JobToFill/issues/new?template=form-fills-wrongly.yml). It holds the form with your details taken out, and what JobToFill did with each field, so the form can be rebuilt as a test.

## AI answers don’t appear

- Add a key under Settings › _Cover letters & AI_ and click **Test connection**: it says whether the key works, and why not (no credit, a wrong key, a model the provider doesn’t offer, a firewall or ad blocker in the way), with a link to the page that puts it right. With keys for two providers, the other one takes over when one is out of credit.
- “This key belongs to a whole organisation” (Anthropic): paste the workspace’s ID in the box that appears under the key. It’s in the ID column at [platform.claude.com/settings/workspaces](https://platform.claude.com/settings/workspaces) and starts with `wrkspc_`. Or make a new key inside a workspace, which needs none.
- “This key’s organisation doesn’t take requests from a browser” (Anthropic): an organisation with zero data retention or HIPAA settings turns browser extensions away, whichever key you use. Use a key from your own account, or another provider.
- Check “Answer new questions with AI when I fill a page” is on, or use _Answer them with AI_ in the popup for one page.
- AI answers run only on job applications, never on checkout or sign-up pages. A step of nothing but the employer’s own questions (iCIMS’s _Job Specific Questions_) counts: it is part of the application. So does a recruiter’s follow-up questionnaire (Greenhouse’s `app2.greenhouse.io/application_form/…`, or a page whose title or headings name an internship, a graduate programme or a candidate questionnaire). For any other form’s open questions, switch on Settings › _Cover letters & AI_ › _Answer open questions on any form, not just job applications_.
- The popup’s AI card lists the questions it left for you, and why. Diversity questions, declarations, ID numbers and your date of birth are held back, and legal and health questions until you’ve written _Answer guidance_; switch any of them on under Settings › _Cover letters & AI_ › _Questions the AI may also answer_ (the popup says which). Passwords, card details and marketing opt-ins never go. A fact your CV, profile and guidance don’t give (a referrer’s name, a test score) is left for you rather than guessed.

- When the provider turns a request down, the popup’s card and the letter studio say what is wrong, with a link to the page that puts it right (_Add credit_, _Open your API keys_, _Change the spending limit_). Change what you need to, then press _Try again_: the studio takes the key and model you have now, without a reload.
- “Your browser hasn’t allowed it on websites yet” (Firefox): press _Allow_ at the top of the popup or of Settings.

## It says my material doesn’t mention something

- “Check this is true: 40 isn’t in your material” or “Your material doesn’t mention Rust”: the answer has a number or a skill that isn’t in your CV, profile, story, notes or answer guidance. It is there to be read, never a stop. If it is right, leave it, and add it where the AI looks (Settings › _Your story_, or your CV) so that it isn’t doubted next time. If it isn’t, take it out: in the panel beside the page, _Change it here_ › _Take out what I can’t prove_.
- “Your material doesn’t say anything about a Goldman internship.”: you asked for a change that needs something the AI can’t find, and it makes nothing up. Add it to Settings › _Your story_ and press again, or type it into the answer yourself.
- What you type yourself is taken as your word and isn’t doubted. What you only ask for in _Or say what should change_ goes in with the doubt beside it.

## Apply for me stopped before the end

The popup (and the message on the page) says why and what to do: the field and the reason, such as “Fill in “Gender” (step 4 of 5) (a question JobToFill leaves to you…), then press Apply for me again”. Do that, then press _Apply for me_ again: it carries on from the step you’re on. It stops on purpose at the step that submits (“Ready to submit…”): check the application and press _Submit_ yourself. If it stops with “the page still says …” after three tries, the site is turning the step down for something JobToFill can’t see in a field: read the site’s message on the page. An answer you typed yourself is never changed, even when the site turns it down: correct it, then press _Apply for me_ again.

## A form on Tonight’s list didn’t fill

- Bring its tab to the front: a form is filled when you open its tab, never behind another one. “It fills when you open it” means it is waiting for that.
- It fills by itself once. If you stopped it, or it stopped, press _Try again_ on the list, or _Apply for me_ in the popup.
- Leave the window in view while it fills. A tab that is covered or behind another is slowed down by the browser, and can take minutes.
- “Press the site’s own Apply button”: the page only describes the job. Press its _Apply_, and the form it leads to is filled by itself.
- “Its tab went on to another page”: _Open again_ opens the application afresh and leaves your tab as it is.
- “The page didn’t load”: check your connection and press _Try again_.
- “Its page says this job is closed”: the job is taking no more applications. If you think it is wrong, open it and press _Apply for me_ on its form.
- “It opened a list of jobs”: the address in the shortlist leads to a list. Open the job itself there, then press _Apply for me_.
- “Waiting: 20 are ready for you already”: send some of those, or take them off the list, and the next ones are opened.

## Firefox removed JobToFill when it restarted

That was a temporary install from `about:debugging`. Install the signed `jobtofill.xpi` from the [latest release](https://github.com/rob435/JobToFill/releases/latest) instead: it stays installed and updates itself. Your details come back from the backup file (see below).

## My details are gone after reinstalling

The settings page and the popup offer to restore the backup file JobToFill keeps in **Downloads › JobToFill › jobtofill-backup.json**. If they don’t, open Settings › _Backup & restore_ › _Choose backup file…_ and pick it. A Chromium install from source keeps its details when you move the folder, since the manifest pins its ID.

## Emailed codes aren’t filled in

- Connect your inbox under Settings › _Email codes_ and click **Test**: it reads your newest email. The inbox must be the one you apply with.
- Codes are only filled on secure (`https://`) pages, and only from an email that comes from the site asking: the same domain, the same job portal (a Workday page and a Workday email, naming the same employer when the page names one: Acme’s code isn’t typed into another employer’s page on that portal), or an email that links back to the page. A code from anyone else is offered with a _Use it_ button instead.
- With _Fill codes by themselves_ off, codes only go in when you fill the page. Right-click the box › _Insert verification code from email_ takes the newest code, whoever sent it.

## A test’s date is wrong or missing

- Open _Applications_ › _More_ on that row: it shows each date with the sentence it was read from. _Change_ puts it right, and yours is kept from then on; _Remove_ takes it off.
- **No date.** The email said none JobToFill could be sure of (“as soon as possible”), its date is a picture or in an attachment, or it came more than 14 days before JobToFill first looked for dates. An email you put on an application yourself brings none either. Press _Set a date_.
- **“due about…”** was worked out from words like “within 5 days”, counted from when the email was sent. The test’s own page has the exact time.
- **The time is an hour or more out.** Times are shown in your computer’s time zone. An email that names none is taken to mean yours: check it if the employer is in another country.
- **No _Open the test_.** The email had two links that could be it, or one on a site that is neither a known test system’s, the sender’s nor the employer’s. Open it from the email.
- **A closing date is wrong.** It came from the posting, Trackr’s list or your shortlist. _Change_ sets your own.

## “This is a list of jobs” or “This page describes the job”

There is no application form on the page: only a search, filters, or a sign-up for job alerts, which JobToFill leaves alone. Open the job, press its _Apply_ button, then press the same JobToFill button on the form. If it is wrong about the page, right-click a box › _Insert from profile_ still fills that box.

“This job is closed” gives the page's own words for it. JobToFill says so only on a page with no application form: where the page is wrong and the form still opens, press the button there.

“The form on this page is for writing to the employer” means that its only form is a contact form (name, e-mail address, message). The application is behind the page's own _Apply_ link: the popup's button opens it where the page has one. _Fill_ still fills the contact form when you want to write to them.

## “The form is gone” or “the page couldn’t take the file”

- **The form is gone.** The site took its form away after it was filled, often because an upload failed (“Sorry, an unknown error occurred”). Reload the page, then press the same button again.
- **The page couldn’t take the file.** The site turned your CV or letter down twice (“Upload failed. Please try again.”). Attach it yourself; if that fails too, the trouble is the site’s, or the file’s type or size.

## The cover letter can’t find the job

- Open the application from the job’s own page (its _Apply_ button), not from a bookmark or an email link: JobToFill remembers the posting you came from.
- Switch on Settings › _Cover letters & AI_ › _Also look in my browsing history_, so it can find the posting you read earlier. Or keep the posting open in another tab: it is read there.
- Or click _Wrong job? Paste it_ on the cover letter page, or _Paste the description_ where Quick apply stopped for it, and paste the job’s address or its description.

## My CV wasn’t attached

- You asked for a tailored CV (_Fill + letter & CV_, _Apply for me_) and it couldn’t be written: the page and the popup say why. _Try again_ writes it; _Attach my usual CV_ puts your own in, on the application’s later steps too. JobToFill never puts your usual CV there without saying so.
- “Next in the queue”: three applications are written for at a time. It goes in when its turn comes.
- “This page doesn’t say whether it is still that one”: nothing on the page, nor the way you got there, shows that it belongs to the application the CV was tailored for. Press _Use the tailored CV here_ if it does.

## Known limitations

- Detection is heuristic. Unusual forms may need a custom answer, or one right-click _Insert from profile_. _Show detected fields_ shows what was recognised.
- Some heavily customised widgets may ignore programmatic input. A box that doesn’t keep a value set from script is typed into key by key, then pasted into; one that still doesn’t keep it, or keeps turning it down, is outlined in red and listed under _Check_ so you know to look.
- Undo can’t clear a dropdown that has no clear (×) button, a radio choice, or a date typed in parts (MUI X), or remove a file once the site has replaced its upload box.
- “Enter manually” cover-letter boxes that only appear after a click aren’t opened for you.
- _Add another_ is clicked only in sections headed _Education_, _Work Experience_ or _Languages_ (and the like); other repeating sections (websites, certifications) are left as they are.
- It never solves CAPTCHAs (it waits for you), and won’t run on browser pages or extension stores.
- Signing in for you covers sign-in and sign-up forms with a password box. Email-first sign-ins (Oracle Recruiting Cloud’s “Email address → Next → PIN”, iCIMS’s “Next”) are filled but their _Next_ is left for you; the password page that follows is then filled and signed in, and a PIN or code still typed in from your inbox. Sign-up forms with security questions (some Taleo sites) stop and say what’s left to fill. SuccessFactors’ older “Choose File → Upload” document dialog isn’t driven; attach the file there by hand.
- “You have an account with … here, but it didn’t take your default password”: JobToFill won’t create a second one, nor send that password again for half an hour. Press the site’s _Forgot your password?_, set it to your default password, and press Fill. If it’s wrong and you never had an account there, press _Create Account_ yourself.
- The cover letter writer and AI answers need an AI provider account (Anthropic for Claude, OpenRouter, DeepSeek or similar). Their checks catch invented numbers, skills, names and claims, but read the letter and every orange-outlined answer before you submit: the AI can still describe something more strongly than you would, or pick a preference you wouldn’t.
- AI answers read a custom dropdown’s options by opening it. Searchable lists (schools, cities) are answered by typing, so an unusual option may not be found.
- The job description is found and checked for 97% of the live postings tested (236 graduate and internship roles from Trackr’s UK, US, Hong Kong, French and German trackers, across 25+ job sites) when you open the application from the job’s page, and for 86% when you land on the application directly. No posting for another job was ever accepted as the same job. Some employers (Amazon, law firm portals, SuccessFactors’ newer career sites such as apply.careers.hsbc.com) send _Apply_ to a sign-in page that drops the job’s ID: start from the job’s page, switch on the browsing-history search, or paste the description.
- CV text is read from text-based PDFs and Word files. Scanned (image-only) PDFs have no text to read.
