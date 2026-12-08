# Plain-language pass (plan)

Goal: someone who has never designed electronics can use VX Design end to end, in any country. Every screen answers
three questions in everyday words: **what is this, where does it stand, what do I do now?** Technical detail stays one
click away ("Show the technical details"), never removed.

## Rules for every screen
1. One sentence at the top: what this page is for and what to do here.
2. Names people know: "circuit drawing" not "schematic", "board design" not "layout", "parts list" not "BOM",
   "casing" not "enclosure", "check" not "validation", "step" not "task". The technical word in brackets the first time.
3. One obvious main button per decision, named for the outcome ("Approve and start the work").
4. Every number says what it means ("$4.20 so far of your $25 limit").
5. No internal keys (enc-detail, tc-layout) in the main text; show the step's plain name.
6. Read-aloud works on every page (done); text written so it sounds right spoken.
7. Ready for translation: all wording kept in one place per screen (message files), no text built from fragments.

## Order of work
1. **Glossary and wording file** (`apps/web/lib/words.ts`): the plain name for every step type, status, check and file
   kind, used everywhere. Step titles from the planner get a plain one-line summary (the planner writes it).
2. **Runs and run page**: statuses, stop reasons, "What you need to do", attempts, budgets, step cards.
3. **Plan pages**: task list grouped by stage with plain names; technical brief behind "details".
4. **Workspace**: viewer labels, activity feed in plain sentences instead of log lines.
5. **Questions and approvals**: each question explained with "what happens if you pick this", costs and time.
6. **Reports** (power, fit, checks, parts list, manufacturing files): a plain summary card on top of each.
7. **Overview, Inputs and guided setup**: first-time walkthrough ("Step 1 of 5: tell us what you want to build").
8. **Help** (`docs/help/README.md`) becomes in-app help pages and tooltips.
9. **Translation**: extract wording into message files; start with English plus one more language to prove it.

Each step: rewrite, show screenshots, adjust after your feedback, keep the e2e tests passing.

## Progress
- [x] 1. Word list: `apps/web/lib/words.ts` (step and run states, kinds of work, risk, checks, check results, file names).
- [x] 2. Runs: run states (header, runs list, side panel), step states, kinds of work and risk in the step table,
  "Waiting for your OK", activity list with step titles and plain states; live panel ("Working on 2 steps", "design
  computer connected", "AI used so far $x of your $y limit"); spending limits; "How this run works"; the run summary
  ("What this run did", "What to do next", "What it made", "VX Design's checks", written by the workers in plain words
  with step names); tabs Summary / Steps / Activity; messages about the design computer instead of "workers".
- [x] 3. Plan pages: plain plan states ("In use", "Waiting for approval", "Replaced by a newer version"); header "N steps ·
  about X hours of design work · N ask for your OK"; step cards by title with kind of work, risk and state in words
  ("asks for your OK", "already done"); step codes, requirement codes, "done when" tests, tools and time behind
  "Technical details", dependencies by step title; "Start the work" form ("How often to ask you", "AI limit ($)",
  "Computer time limit ($)", "Extra tries per step"); "Make a new version to change it"; "Decisions on this plan".
- [x] 4. Workspace: activity feed in plain sentences (`apps/web/lib/activity.ts`: "Board design, try 3: 12 connections
  still to fix", "Finished: waiting for your OK"), with step titles, repeats folded ("3 times"); internal sub-steps, scratch
  files and AI calls left out, and any line with a money amount or model name scrubbed (staff only, never clients);
  viewer tabs "Circuit drawing" / "Board design", file names in words; plain step states and plurals; "Send back with a
  note"; the model name under chat answers moved to a tooltip.
- [x] 5. Questions and approvals: every choice of a question carries one sentence on what it leads to (cost and time
  included), written by the step summary for new questions (`digest-v3`, `option_effects`) and by "Explain what each
  choice leads to" for older ones (once per question, stored); choices shown as rows with the effect beside each.
  Approval cards (run page and workspace) say what Approve and Send back each do, naming the steps that start next;
  "Approve" / "Send back with a note" instead of "Approve and commit" / "Return for rework".
- [x] 6. Reports: every report page opens with a summary card (`components/ReportSummary.tsx`): "Looks good" /
  "Worth a look" / "Needs fixing", a plain headline, a few sentences and "What to do", built from the report's own
  numbers (circuit wiring, board layout rules, 3D shapes, factory files, parts list with prices, casing fit, datasheet
  checks, power and battery). The engineering tables follow under "The technical detail". Report pages have plain
  titles and states, a "Download this file" button, the step's checks in plain words, and file details folded away.
- [x] 7. Walkthrough: the Overview opens with a "Getting started · Step N of 5" card (`components/Walkthrough.tsx`) that
  names the next open step ("Tell us what you want to build", "Show what it should look like", "Answer a few questions
  about it", "Add your documents", "Check and make the plan"), says in one sentence what to do, and has one button
  straight to it; once a plan exists it points at "Approve the plan", then "Start the work", and goes away when the work
  has started. The guided set-up uses the same titles and sentences, plain field labels with the technical word in
  brackets (intake, specification, radios, standards, feasibility check), "N of 11 things filled in", "What you've given
  us" and "Recent changes". Overview, set-up and Project inputs each open with one sentence. All the wording is in
  `lib/walkthrough.ts`, ready for translation.
- [x] 8. Help: **Help** in the top menu opens `/help`: 24 topics in 7 groups, each a page that opens with its
  one-sentence summary, button names in bold exactly as on screen, related topics, and a search. A small **?**
  (`<HelpTip topic=… />`) next to the walkthrough, requirements, the plan, plan approval, proposed plan updates, the run's
  "What you need to do", attempts, a stopped run, questions, To do, every report summary and the design viewer shows
  the summary on hover or focus and opens the page. Read-aloud skips the tooltips. All wording is in `lib/help.ts`
  (replacing `docs/help/README.md`), checked against today's button names; `e2e/help-flow.mjs` opens every topic.
- [x] 9. Translation, proved with French. The language is a cookie (`vx-lang`), chosen in the top bar; until then the
  browser's language is used (a French browser gets French). `<html lang>` follows it (`fr-CA`), so read-aloud picks a
  French voice. Wording is in message objects, English as the source, one file per other language with the same shape
  (the type system rejects a missing key): `lib/walkthrough.ts` + `lib/messages/walkthrough.fr.ts`, `lib/help.ts` +
  `lib/messages/help.fr.ts` (all 24 topics), `lib/chrome.ts` (top bar). Translated so far: top bar, Overview walkthrough
  and intro, guided set-up, Project inputs intro, all help and tooltips. Still English: the rest of each screen (project
  tabs, upload boxes, save notices, the plan, run and report pages, `lib/words.ts`); French help keeps those screens'
  button names in English, as they appear. To add a language: add it to `lib/locale.ts` and copy each `*.fr.ts` file.
  `e2e/language-flow.mjs` covers it.

Screen-by-screen translation (after step 9):
- [x] `lib/words.ts` + `lib/messages/words.fr.ts`: plan, step and run states, kinds of work, risk, checks, results and
  file names, through `words(locale)`; every page that shows them passes the reader's language. Activity-feed lines
  (`lib/activity.ts`) stay English for now.
- [x] Project menu (`lib/nav-words.ts`): tabs, grouped pages, badges, alerts.
- [x] Rest of the Overview page (`lib/overview-words.ts`): tiles, section buttons, and the Documents, Requirements,
  Plans and runs, Standards and Team tabs. Requirement, extraction and role names are translated too.
- [x] Plan pages (`lib/plan-words.ts`): the plan at a glance and each plan version (approval, steps by stage with French
  stage names, start-the-work form, decisions). The plan notices and cards shown on several screens (new since the
  plan, plan being made, proposed plan updates) use `lib/plan-card-words.ts`, which client components can import too.
- [x] Run pages (`lib/run-words.ts`): one run (live panel, what you need to do, controls, approvals, summary, steps,
  activity), the list of runs, the runs side menu and the run chat. Messages written by the workers (stop reasons,
  step messages) stay as written.
- [x] Workspace: progress strip, chat (also the corner chat and the chat box), design viewer tabs and views, agent activity and checklist (`lib/workspace-words.ts`).
- [x] Reports: the plain summary of every report, section titles, check sentences and verdicts, and the result page (`components/ReportSummary.tsx`, `lib/plain-checks.ts`, `lib/report-words.ts`). The technical tables under "The technical detail" stay in English: they are for engineers and quote the tools' own terms.
- [x] Questions and To do (`lib/questions-words.ts`): the questions, choices, answers and read-aloud text; the printable file checklist.
- [x] Save notices (`lib/notice-words.ts`: the banner and the scroll toast look up the English sentence; unknown ones show as written), upload boxes and the file picker (`lib/upload-words.ts`), the live run strip, step progress and fix suggestions. Client components read the language from `useLocale()` (`components/LocaleProvider.tsx`). Guidance saved from a suggestion stays English: it is written for the design agent.
- [x] Activity feed (`lib/activity.ts`): each rule reads the event kind and its numbers from the worker's stored line and says it in the page's language, so old lines show in French too and no new columns are needed. A worker's own reason after "failed:" or "error:" stays as written.

Still English on purpose: the technical tables under reports, staff-only pages (suppliers, knowledge, RFQs, optimisation, AI usage) and their notices, and guidance saved for the design agent.
