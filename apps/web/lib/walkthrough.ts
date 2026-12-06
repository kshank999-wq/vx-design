/**
 * The words of the first-time walkthrough (guided setup), kept in one place so they can be translated. Each step has a
 * plain title, one sentence on what it is for and what to do, the name of its main button, and a short name for the
 * step list. The technical word, where there is one, is given in brackets the first time.
 */
export interface WalkStep { title: string; intro: string; button: string; short: string; sub: string }

export const WALK_STEPS: WalkStep[] = [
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
];

/** Plain names for the readiness checks (by key), shown on the last step. */
export const WALK_CHECK: Record<string, string> = {
  identity: "Name and purpose", class: "Kind of product", visuals: "A sketch, photo or concept picture", use: "Who it's for and what it does",
  markets: "Where it will be sold", qty: "How many to make", power: "How it's powered", specs: "A specification",
  reqs: "Requirements read from the documents", prior: "Parts already chosen or earlier designs (if you have any)", plan: "A plan",
};

/** Field labels for the setup forms. */
export const WALK_FIELD = {
  name: "Name", code: "Your own reference code (optional)", description: "What it does, in a sentence", kind: "Kind of product",
  use: "Who uses it, and for what", markets: "Where it will be sold", quantity: "How many in the first batch", unitCost: "Target cost to make one",
  size: "Largest size it may be (mm)", power: "How it's powered", radios: "Wireless (radios)", standards: "Rules it must meet (standards)", notes: "Anything else",
  feasibility: "Not sure it can be done? Check it can be built (a feasibility check): anything that looks hard is listed as a risk.",
  feasibilityButton: "Check it can be built",
};

/** What comes after set-up, shown on the Overview once the five steps are done. */
export const AFTER_SETUP = {
  building: { title: "The plan is being made", intro: "This takes a few minutes; the page updates on its own.", button: "" },
  approve: { title: "Approve the plan", intro: "Read the design steps and their time estimates, then approve the plan or send it back with notes.", button: "Read and approve the plan" },
  start: { title: "Start the work", intro: "The plan is approved. Choose how often you want to be asked, set your limits, and start.", button: "Start the work" },
};

export const WALK_TEXT = {
  heading: "Getting started",
  stepOf: (n: number, of: number) => `Step ${n} of ${of}`,
  doneOf: (n: number, of: number) => `${n} of ${of} done`,
  ready: (done: number, total: number) => `${done} of ${total} things filled in`,
  readyLabel: "Ready to plan",
  given: "What you've given us",
  recent: "Recent changes",
  nothingYet: "Nothing yet",
  steps: "Steps",
  back: "← Back",
  fillIn: "fill this in",
  openWorkspace: "Open the workspace",
  needReqs: "Add a specification and read its requirements first (step 4).",
  noSpec: "No written description? Answer plain questions in the requirement wizard instead, and we draft the requirements with you.",
  saved: "Saved as you go.",
  later: "Skip for now",
  continueSetup: "Continue setting up",
};
