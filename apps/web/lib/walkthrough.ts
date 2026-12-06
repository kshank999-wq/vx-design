/**
 * The words of the first-time walkthrough (guided setup) and the page intros around it, in every language. English is
 * here; other languages are in lib/messages/walkthrough.<code>.ts with the same shape. Each step has a plain title, one
 * sentence on what it is for and what to do, the name of its main button, and a short name for the step list. The
 * technical word, where there is one, is in brackets the first time.
 */
import type { Locale } from "@/lib/locale";
import { fr } from "@/lib/messages/walkthrough.fr";

export interface WalkStep { title: string; intro: string; button: string; short: string; sub: string }

export const en = {
  steps: [
    { title: "Tell us what you want to build", short: "What you want to build", sub: "Name, one-line purpose, kind of product",
      intro: "Give the product a name and say in a sentence what it does. Everything here can be changed later.",
      button: "Save and continue →" },
    { title: "Show what it should look like", short: "How it should look", sub: "Sketches, photos, concept pictures",
      intro: "Add sketches, photos or pictures of products you like: the casing and the concept pictures start from these.",
      button: "Continue →" },
    { title: "Answer a few questions about it", short: "A few questions", sub: "Who uses it, where it's sold, power, wireless",
      intro: "Who it's for, where it will be sold, how it's powered and how it connects (the intake): the plan and the check that it can be built use these answers.",
      button: "Save and continue →" },
    { title: "Add your documents", short: "Your documents", sub: "Written description, parts, earlier designs",
      intro: "Add the written description of the product (the specification); we read the requirements out of it. Parts you've already chosen and earlier designs are built on, not redone.",
      button: "Continue →" },
    { title: "Check and make the plan", short: "Check and make the plan", sub: "See what's missing, then make the plan",
      intro: "See what is still missing, then make the plan: the list of design steps, each with a time estimate, for you to approve.",
      button: "Make the plan" },
  ] as WalkStep[],

  /** Plain names for the readiness checks (by key), shown on the last step. */
  check: {
    identity: "Name and purpose", class: "Kind of product", visuals: "A sketch, photo or concept picture", use: "Who it's for and what it does",
    markets: "Where it will be sold", qty: "How many to make", power: "How it's powered", specs: "A specification",
    reqs: "Requirements read from the documents", prior: "Parts already chosen or earlier designs (if you have any)", plan: "A plan",
  } as Record<string, string>,

  /** Field labels for the setup forms. */
  field: {
    name: "Name", code: "Your own reference code (optional)", description: "What it does, in a sentence", kind: "Kind of product",
    use: "Who uses it, and for what", markets: "Where it will be sold", quantity: "How many in the first batch", unitCost: "Target cost to make one",
    size: "Largest size it may be (mm)", power: "How it's powered", radios: "Wireless (radios)", standards: "Rules it must meet (standards)", notes: "Anything else",
    feasibility: "Not sure it can be done? Check it can be built (a feasibility check): anything that looks hard is listed as a risk.",
    feasibilityButton: "Check it can be built", other: "Others, comma separated", otherPower: "Other (e.g. 2S 3000 mAh)",
  },

  /** Names of the product classes (by key). */
  kinds: { handheld: "Handheld device", wearable: "Wearable", iot_sensor: "Connected sensor (IoT)", desktop_av: "Desktop / AV gear",
    industrial: "Industrial", automotive: "Automotive", medical: "Medical", other: "Other" } as Record<string, string>,

  /** What comes after set-up, shown on the Overview once the five steps are done. */
  after: {
    building: { title: "The plan is being made", intro: "This takes a few minutes; the page updates on its own.", button: "" },
    approve: { title: "Approve the plan", intro: "Read the design steps and their time estimates, then approve the plan or send it back with notes.", button: "Read and approve the plan" },
    start: { title: "Start the work", intro: "The plan is approved. Choose how often you want to be asked, set your limits, and start.", button: "Start the work" },
  },

  text: {
    heading: "Getting started",
    stepOf: (n: number, of: number) => `Step ${n} of ${of}`,
    doneOf: (n: number, of: number) => `${n} of ${of} done`,
    next: (what: string) => `Next: ${what.charAt(0).toLowerCase()}${what.slice(1)}`,
    ready: (done: number, total: number) => `${done} of ${total} things filled in`,
    readyLabel: "Ready to plan",
    readyRing: "READY",
    given: "What you've given us",
    recent: "Recent changes",
    nothingYet: "Nothing yet",
    steps: "Steps",
    back: "← Back",
    fillIn: "fill this in",
    openWorkspace: "Open the workspace",
    needReqs: "Add a specification and read its requirements first (step 4).",
    noSpec: "No written description? Answer plain questions in the requirement wizard instead, and we draft the requirements with you.",
    openWizard: "Open the requirement wizard",
    saved: "Saved as you go.",
    title: "Set up the project",
    crumb: "setup",
    setupIntro: "Five short steps to get from an idea to a plan you can approve; skip any step and come back to it later.",
    overviewIntro: "Everything about this project in one place: follow the next step below, or open the workspace to see the design and talk it through.",
    inputsIntro: "Everything the plan is made from: add your documents, pictures, chosen parts and earlier designs, then make the plan.",
    backToSetup: "Back to the guided set-up",
    guidedSetup: "Guided setup",
    invite: "You can invite your team and clients later, from the",
    teamTab: "Team tab",
    pictures: (n: number) => n === 1 ? "1 picture" : `${n} pictures`,
    conceptRounds: (n: number) => n === 1 ? "1 concept round" : `${n} concept rounds`,
    markets: (n: number) => n === 1 ? "1 market" : `${n} markets`,
    radios: (n: number) => n === 1 ? "1 radio" : `${n} radios`,
    specs: (n: number) => n === 1 ? "1 specification" : `${n} specifications`,
    reqs: (n: number) => n === 1 ? "1 requirement" : `${n} requirements`,
    parts: (n: number) => n === 1 ? "1 part" : `${n} parts`,
    versions: (n: number) => n === 1 ? "1 version" : `${n} versions`,
    plan: "Plan",
    planNotMade: "not made yet",
    picturesSoFar: (pics: string, rounds: number) => `${pics} so far${rounds ? `, ${rounds === 1 ? "1 round" : `${rounds} rounds`} of concept pictures` : ""}.`,
    seeThemOn: "See them on",
    projectInputs: "Project inputs",
    drawIdeas: "No pictures yet? We can draw a few ideas (concept pictures) from what you've told us; the one you pick becomes the look of the product.",
    drawButton: "Draw concept pictures",
    prefilled: (from: string) => `Some answers were filled in from ${from}. Check them and press Save to keep them.`,
    specTile: (n: number): string => n === 1 ? "specification" : "specifications",
    reqsReadFrom: (reqs: string, specs: number) => `${reqs} read from ${specs === 1 ? "it" : "them"}`,
    partsTile: (n: number): string => n === 1 ? "part already chosen" : "parts already chosen",
    partsSub: "with their datasheets and 3D shapes",
    priorTile: (n: number): string => n === 1 ? "earlier design brought in" : "earlier designs brought in",
    priorReady: "what can be reused is listed",
    priorNotReady: "what can be reused isn't listed yet",
    addSpec: "Add the written description",
    toInputs: "To read the requirements out of it, or to add parts you've chosen and earlier designs, go to",
    saving: "Saving…",
    checking: "Checking…",
    starting: "Starting…",
  },
};

export type Walk = typeof en;
const ALL: Record<Locale, Walk> = { en, fr };

/** The walkthrough's words in a language. */
export const walkthrough = (locale: Locale): Walk => ALL[locale];
