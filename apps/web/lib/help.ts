/**
 * The in-app help: every topic, in plain words, kept in one place so it can be translated. Each topic has a one-sentence
 * summary (used as the tooltip next to the thing it explains) and a body for its help page. Button and tab names are
 * written in **bold** exactly as they appear on screen. The technical word, where there is one, is in brackets the first
 * time. This file replaces docs/help/README.md. Other languages are in lib/messages/help.<code>.ts, with the same topic
 * ids; button names there are written as they appear on screen in that language.
 */
import type { Locale } from "@/lib/locale";
import { fr } from "@/lib/messages/help.fr";
export type HelpBlock = string | { list: string[] } | { steps: string[] } | { h: string };
export interface HelpTopic { id: string; group: string; title: string; summary: string; body: HelpBlock[]; see?: string[] }

const GROUPS: string[] = ["Getting started", "The plan", "The work", "Your decisions", "Seeing the design", "Your files", "Getting around"];

const TOPICS: HelpTopic[] = [
  // Getting started
  { id: "getting-started", group: "Getting started", title: "Your first project, step by step",
    summary: "Five short steps take you from an idea to a plan you can approve; the Overview always shows the next one.",
    body: [
      "When you open a new project, the Overview shows a **Getting started** card: which step comes next, one sentence on what to do, and one button that goes straight there.",
      { steps: [
        "**Tell us what you want to build**: a name and a sentence on what it does.",
        "**Show what it should look like**: sketches, photos, or pictures of products you like.",
        "**Answer a few questions about it**: who it's for, where it will be sold, how it's powered and how it connects.",
        "**Add your documents**: the written description of the product (the specification). We read the requirements out of it.",
        "**Check and make the plan**: see what is still missing, then press **Make the plan**.",
      ] },
      "You can skip any step and come back to it. Everything is saved as you go. After that, the card points you to approving the plan and then starting the work.",
      "No written description? Use the **requirement wizard** instead: you answer plain questions and we draft the requirements with you.",
    ], see: ["plan-page", "your-mock-up"] },

  { id: "requirements", group: "Getting started", title: "Requirements",
    summary: "A requirement is one thing the product must do or be, read from your documents and linked to the exact sentence it came from.",
    body: [
      "We read your specification and pull out each thing the product must do or be (a requirement), for example \"runs for 8 hours on one charge\". Each one links back to the sentence it came from.",
      "**Unclear** requirements could be read more than one way; the reason is noted with them. Confirm the ones that are right and reject the ones that don't apply before you make the plan.",
    ] },

  // The plan
  { id: "plan-page", group: "The plan", title: "The plan",
    summary: "The plan is the list of design steps, in order, each with a time estimate; nothing is built until you approve it.",
    body: [
      "**Plan** in the project menu shows the latest plan: the new version waiting for you, or the one in use. Each step says what kind of work it is, how risky it is, and whether it **asks for your OK** before the work goes on.",
      "Each step is highlighted in the colour of the plan version that last changed it, and the **Changes** list shows every change, newest first. Click a change to jump to its step. **Technical details** under each step shows its code, what it comes after and which requirements it meets.",
      "To change a step yourself, press **Make a new version to change it**, then **Edit this step**.",
      "**Stuck, or not sure what is left?** Press **Revise and Update Plan**. The design agent reads where the plan in use stands (which steps are done, which are stuck and why, and every hold-up) and writes an **addendum**: the same plan with the stuck steps given a way forward, plus **What's left** and **Problems and how to solve them**, each saying who does it (the design agent, you, or a worker or tool to set up). It is named after the plan it continues, so an addendum to v12 is **v12B**, the next one v12C. Finished steps are kept as they are, and nothing changes until you approve it.",
    ], see: ["approving-a-plan", "plan-updates"] },

  { id: "approving-a-plan", group: "The plan", title: "Approving a plan",
    summary: "You approve the plan, never the design agent; before you do, the page shows exactly what changes and which steps will run again.",
    body: [
      "**You do. The design agent never approves anything; it only suggests.** Before you decide, the plan page says **What changes if you approve**:",
      { list: [
        "steps **taken out**, **changed** (what it said and what it says now) and **new**;",
        "the steps that must be done (again), in order, each with the reason;",
        "steps that are already done and still valid: their finished work is kept. Tick any you want redone anyway.",
      ] },
      "Then choose one:",
      { list: [
        "**✓ Approve and start the run**: this plan becomes the one in use and the work starts, with your last limits and settings.",
        "**Approve only**: approve now and start the work later from the same page.",
        "**Send it back with notes**: say what should change.",
      ] },
      "The first time, the plan is compared with your concept pictures and mock-ups. If they disagree, the differences appear at the top: choose **Approve anyway, as it is**, or **Yes, update the plan** to make one corrected version. An engineer sees **Submit to the owner for approval** instead.",
      "A draft made before a newer plan was approved is marked out of date: approving it would undo the newer changes. Press **Archive this draft** to put it away (it is kept, never deleted).",
    ] },

  { id: "plan-updates", group: "The plan", title: "Proposed plan updates",
    summary: "When something new comes up, the design agent suggests a change to the plan; nothing changes until you say yes and approve it.",
    body: [
      "Suggestions come from what you write in the chat, or from comparing the plan with your concepts and mock-ups. Each appears in the chat and under **Proposed plan updates** on the Workspace and the Questions page. It is one decision wherever you make it:",
      { list: [
        "**Yes, update the plan** makes a new draft version; nothing changes until you approve it;",
        "**Not needed** (or **No, carry on** when the work was paused for it) closes it;",
        "once a newer plan is approved, older suggestions are out of date and disappear, so an old idea can never undo a newer decision.",
      ] },
      "The plan is updated, not rebuilt: only the steps affected by the change are done again.",
    ] },

  // The work
  { id: "runs", group: "The work", title: "What a run is",
    summary: "A run is the design computer working through an approved plan, step by step.",
    body: [
      "A **run** works through an approved plan in order: requirements, circuit drawings, parts, board designs, casing, factory files. Runs are numbered in the order they started. Only one run of a plan works at a time; if you restart an older one, its finished work is kept and the unfinished steps move over.",
      "Colours: **green** working now, **amber** stopped or paused and waiting for you, **gray** replaced by a later run, **red** cancelled or failed, **blue** finished.",
      "You can close the browser: the work carries on, and the summary is on the run page when it finishes.",
    ], see: ["why-a-run-stops", "what-you-need-to-do"] },

  { id: "attempts", group: "The work", title: "Tries at a step (attempts)",
    summary: "An attempt is one complete try at a step; a few is normal, but the same failure again and again means more tries won't help.",
    body: [
      "An **attempt** is one complete try at a step, from the start. For a board design, one attempt is:",
      { steps: [
        "the design agent places all the parts on the board;",
        "the router draws the copper tracks between them;",
        "if something is left unconnected, the parts are rearranged and it tries again, up to 4 rounds;",
        "if it is still not fully connected after the 4th round, that attempt has failed.",
      ] },
      "The number counts every try at that step, across all runs. It goes up when a run retries a failed step on its own, or when you press **Try again**, a suggested fix, or **Bring back and do it now**. Interruptions don't count: when a design computer restarts, the step carries on as the same attempt.",
      "**Is a high number bad?** A few is normal: each try learns from the last. The same failure again and again (for example \"40 connections left\") means the step is going in circles, and each try costs money. Change something instead: press a suggested fix (such as \"Make the board bigger\"), **Give guidance** in your own words, or **Put on hold and move on**.",
    ] },

  { id: "progress", group: "The work", title: "The progress bar",
    summary: "An estimate of how far a step has got and the time left, based on how long similar steps took in your project.",
    body: [
      "Each step being worked on shows an estimated progress bar and the time left. It comes from how long finished steps of the same kind took in your project and, for steps that work in rounds, which round it is on.",
      "It never shows 100% until the step is really done. It turns **amber** and says \"taking longer than usual\" when a step runs well past its normal time. The estimate gets better as more steps finish.",
    ] },

  { id: "what-you-need-to-do", group: "The work", title: "What you need to do",
    summary: "The box on a run that lists everything waiting for you: problems, results to approve, steps on hold and questions.",
    body: [
      { list: [
        "**Could not finish**: a step failed. Read what went wrong, then press a suggested fix, **Try again**, **Give guidance**, or **Put on hold and move on**.",
        "**Waiting for you**: results to approve or send back.",
        "**On hold**: steps you chose to skip for now. The work after them carried on without their result. Press **Do it now** when they can be done.",
        "**Saved for later**: steps set aside. Press **Bring back and do it now** to run them.",
        "**Questions**: things the design work needs you to decide. The work doesn't wait, but your answers guide later steps.",
      ] },
    ] },

  { id: "why-a-run-stops", group: "The work", title: "Why a run stops",
    summary: "A run stops when nothing more can happen without you: a step failed, something needs your OK, or a limit was reached.",
    body: [
      "Each run has its own **AI limit** and **computer time limit**, set when you start it. Your account's plan may also have a monthly allowance; when it is used up, runs stop until the 1st of the month or until your plan is changed. The top of the run page says which reason it was.",
    ] },

  { id: "pause", group: "The work", title: "Pausing and giving new orders",
    summary: "Pause the work at any time; write new instructions in the chat and the plan is checked against them before anything else is built.",
    body: [
      "**⏸ Pause** and **▶ Resume** are next to the run's status. While paused, the page still says what the run was doing and what comes next.",
      "To give new orders, write them in the chat. When your message brings new information or a decision (for example \"the casing is moulded plastic now, not aluminium\"), the design agent:",
      { steps: [
        "pauses the work, so nothing more is built on the old plan;",
        "compares it with every step, the requirements, the concepts and the mock-ups, and lists the differences;",
        "proposes the updated plan and asks \"Is this correct?\".",
      ] },
      "Press **Yes, update the plan** to make the new version (then approve it on the Plan page), or **No, carry on** to resume as before.",
    ] },

  { id: "guidance", group: "The work", title: "Giving a step guidance",
    summary: "Tell a step in your own words what to do differently; its next try follows it.",
    body: [
      "On the run page, pick a step in the chat and write what it should do differently. Its next try follows it, and the step shows **Following your guidance** while it works. **What it is doing** shows what the step was asked to make; if that looks wrong, say so in the chat or press **⏸ Pause**.",
    ] },

  // Your decisions
  { id: "questions", group: "Your decisions", title: "Answering questions",
    summary: "Questions are decisions the design work needs from you; each choice says what it leads to.",
    body: [
      "The Questions page lists what the design work needs you to decide. Each choice says what happens if you pick it: what changes in the product, and any effect on cost or time. If it doesn't, press **Explain what each choice leads to**.",
      "**Use all the recommendations** answers every open question with the recommended choice in one go. **This doesn't apply** closes a question that isn't relevant. Not sure? Press **I have a question about this** to ask first.",
    ] },

  { id: "approving-results", group: "Your decisions", title: "Approving a step's result",
    summary: "Some steps stop for your OK; approving lets the steps that build on it start.",
    body: [
      "When a step asks for your OK, its result waits under **Waiting for you**. The page says what each choice leads to: **Approve** lets the steps that build on it start; **Send back with a note** makes it try again, following your note.",
    ] },

  // Seeing the design
  { id: "reports", group: "Seeing the design", title: "Reading a report",
    summary: "Every report opens with a plain summary: one verdict, a few sentences and what to do; the technical detail follows below.",
    body: [
      "Each check result (the wiring check, the board rules check, the parts list, the power design, the casing fit, the factory files) starts with a summary:",
      { list: ["**✓ Looks good**: nothing to do.", "**! Worth a look**: it passed, with notes worth reading.", "**✕ Needs fixing**: usually the design agent fixes it on the next try; the summary says if you need to do anything."] },
      "**The technical detail** underneath is the full report, for engineers. **Download** is at the top.",
    ] },

  { id: "viewer", group: "Seeing the design", title: "The design viewer (Workspace)",
    summary: "The middle of the Workspace shows the design in tabs: files, circuit drawings, board designs, 3D and concepts.",
    body: [
      { list: [
        "**Files**: everything the steps made, grouped by step;",
        "**Circuit drawing**: each board's circuit drawing (the schematic). Zoom with + and −, drag to move;",
        "**Board design**: each board (the layout), from the top and the bottom;",
        "**3D view**: each board with its parts, the casing put together (with a see-through lid) and the casing laid open;",
        "**Concepts**: your mock-up and any concept pictures.",
      ] },
      "Pick the board with the buttons under the tabs. Work in progress shows too, marked \"Work in progress, not checked yet\"; \"Accepted\" means its checks passed and it was approved.",
    ] },

  { id: "casing", group: "Seeing the design", title: "The casing around the screen",
    summary: "When the product has a screen, the casing is designed around the screen and every board, and checked so everything fits.",
    body: [
      "The front (the lid) has an opening over the screen with a small gap behind it for a seal that holds the screen. The back holds the main board on posts, with the other boards beside it. Walls are slightly tapered when the casing will be moulded, so a printed prototype already has the final shape.",
      "The fit check measures every part, board and the screen against both halves. If something touches, the step says which and tries again. Check the sizes on the casing page, and say in the chat if anything should sit elsewhere.",
    ] },

  { id: "your-mock-up", group: "Seeing the design", title: "Your mock-up is the concept",
    summary: "A mock-up you add is used as the look of the product; the plan and the casing are checked against it.",
    body: [
      "A mock-up added on Inputs is used as the concept. To record it as the decided look, open Concepts and press **Freeze REF-n as the concept**. Concept pictures drawn by AI are optional.",
    ] },

  // Your files
  { id: "to-do", group: "Your files", title: "Files to download for us (To do)",
    summary: "A list of datasheets and 3D shapes the design needs that only the part makers publish; download them and add them on Inputs.",
    body: [
      "Some files are only on the part makers' websites: datasheets, 3D shapes (STEP files) and drawings. **To do** lists each one: which part, why it helps and where to look, with **Search the web for it**. Download it, add it on Inputs, and the item ticks itself off.",
      "Only parts whose shape matters for the casing are listed (connectors, buttons, the battery, the screen, modules, card slots). Standard resistors, capacitors and chips already have accurate shapes. When you download a STEP file, choose **STEP AP214**.",
      "**Print checklist** prints the list with tick boxes and \"Assigned to\" and \"Done on\" lines, so you can hand items out.",
    ] },

  { id: "compressed", group: "Your files", title: "Compressed files (ZIP and others)",
    summary: "Drop ZIP, 7-Zip, RAR or tar files on Inputs; they are unpacked and the datasheets and 3D shapes kept.",
    body: [
      "Drop compressed files anywhere on Inputs (except Prior work, where a ZIP is a design from another program): ZIP, 7-Zip, RAR, tar, .tar.gz and similar. They are unpacked, including archives inside archives, and the datasheets and 3D shapes are kept and matched to their parts. Other files inside (pictures, programs, installers) are left out.",
    ] },

  // Getting around
  { id: "chat", group: "Getting around", title: "Talking to the design agent",
    summary: "Ask what something means, or tell the design work what to do, in the chat on every project page.",
    body: [
      "On the run page the chat is the left column; elsewhere press **Ask the design agent** at the bottom right. Ask what something means, or write an instruction the design work should follow.",
    ], see: ["pause", "guidance"] },

  { id: "read-aloud", group: "Getting around", title: "Listening instead of reading",
    summary: "The speaker button at the top right reads the page aloud, highlighting each part as it goes.",
    body: [
      "Press the speaker button at the top right. It reads the page one part at a time and highlights the part being read. You can pause, go back, skip ahead and change the speed. To hear one part only, select it first. It uses your browser's own voice, so it is free and nothing leaves your computer.",
    ] },

  { id: "badges", group: "Getting around", title: "Badges and alerts",
    summary: "The numbers on the project menu show what needs you; a note appears at the bottom right when something new happens.",
    body: [
      "The project menu shows what needs you: plan versions to approve, proposed plan updates, whether a run is **running**, **paused** or **stopped**, results **to approve**, **problems**, and open questions.",
      "When something new comes up while you are on the site, a note appears at the bottom right. Press **🔔 Turn on alerts** once to get desktop notifications too.",
    ] },

  { id: "long-text", group: "Getting around", title: "Long text",
    summary: "Long descriptions show the first few lines; press Read more to open the rest.",
    body: ["Long descriptions (what a step is doing, your guidance, summaries) show the first few lines with **Read more** to open the rest in place."] },
];

const TEXT = {
  title: "Help",
  intro: "Plain answers about using VX Design: pick a topic, or search for a word.",
  search: "Search help",
  searchButton: "Search",
  noMatch: (q: string): string => `Nothing matches "${q}". Try a shorter word, or ask the design agent.`,
  seeAlso: "See also",
  all: "All help topics",
  more: "More about this",
  stillStuck: "Still stuck? Ask the design agent in the chat on any project page: it can explain anything on the screen.",
};

export interface Help { groups: string[]; topics: HelpTopic[]; text: typeof TEXT }
export const en: Help = { groups: GROUPS, topics: TOPICS, text: TEXT };
const ALL: Record<Locale, Help> = { en, fr };

/** The help in a language. */
export const help = (locale: Locale): Help => ALL[locale];
export const helpTopic = (id: string, locale: Locale) => ALL[locale].topics.find((t) => t.id === id);

/** Topics whose words match every word of the query. */
export function searchHelp(q: string, locale: Locale): HelpTopic[] {
  const words = q.toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
  const text = (t: HelpTopic) => [t.title, t.summary, ...t.body.map((b) => typeof b === "string" ? b : "h" in b ? b.h : ("list" in b ? b.list : b.steps).join(" "))].join(" ").toLocaleLowerCase(locale);
  return ALL[locale].topics.filter((t) => words.every((w) => text(t).includes(w)));
}
