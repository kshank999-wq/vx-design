/**
 * Plain words for everything VX Design shows: one place for the names of step states, run states, kinds of work, checks
 * and files, so every screen says the same thing in everyday language, in every language. English is here; other
 * languages are in lib/messages/words.<code>.ts with the same keys. Use `words(locale)` on a screen.
 */
import type { Locale } from "@/lib/locale";
import { fr } from "@/lib/messages/words.fr";

type Map = Record<string, string>;
export interface WordMaps { planState: Map; stepState: Map; runState: Map; work: Map; risk: Map; check: Map; result: Map; file: Map; riskOf: (r: string) => string }

export const en: WordMaps = {
  /** Where a plan version stands. */
  planState: { draft: "Draft: not in use yet", awaiting_approval: "Waiting for your OK", approved: "In use", superseded: "Replaced by a newer version" },
  /** Where a step stands. */
  stepState: {
    draft: "Not started",
    ready: "Up next",
    running: "Working on it",
    validating: "Checking the result",
    awaiting_approval: "Waiting for your OK",
    complete: "Done",
    blocked: "Waiting for an earlier step",
    failed: "Couldn't finish",
    canceled: "Cancelled",
    superseded: "Replaced by a newer plan",
  },
  /** Where a run stands. */
  runState: {
    pending: "Starting",
    running: "Working",
    paused: "Paused",
    completed: "Finished",
    stopped: "Stopped: needs you",
    failed: "Stopped with a problem",
    canceled: "Cancelled",
  },
  /** The kind of work a step does. */
  work: {
    architecture: "Overall design",
    components: "Choosing parts",
    schematic: "Circuit drawing",
    pcb_layout: "Circuit board design",
    power: "Power and battery",
    thermal: "Heat",
    mechanical: "Mechanical fit",
    enclosure: "Casing",
    simulation: "Calculations",
    sourcing: "Parts and prices",
    verification: "Checks and tests",
    manufacturing: "Factory files",
    documentation: "Documents",
    firmware: "Device software",
    software: "Software",
  },
  /** How much could go wrong with a step. */
  risk: {
    low: "low risk",
    medium: "some risk",
    high: "high risk",
    critical: "critical: needs the owner",
  },
  riskOf: (r) => `${r} risk`,
  /** The automatic checks VX Design runs on a result. */
  check: {
    erc: "Circuit wiring check",
    drc: "Board layout rules check",
    bom_check: "Parts list check",
    footprint_check: "Part outline check",
    fit_check: "Casing fit check",
    simulation: "Calculation check",
    power_budget: "Power and battery check",
    dfm: "Can-it-be-made check",
    acceptance_test: "Requirement test",
    other: "Check",
  },
  /** What a check concluded. */
  result: { pass: "passed", warning: "passed with notes", fail: "failed", error: "could not run", skipped: "not run" },
  /** The files steps make, by the last part of their name. */
  file: {
    "kicad-project": "Board project (opens in KiCad)",
    "schematic-svg": "Circuit drawing",
    "schematic-pdf": "Circuit drawing (PDF)",
    "render-top": "Board picture, top",
    "render-bottom": "Board picture, bottom",
    "render-3d": "Board picture, 3D",
    "board-glb": "3D model of the board",
    "board-step": "3D model of the board (STEP, for CAD)",
    "drc-report": "Board layout rules report",
    "erc-report": "Circuit wiring report",
    "model-report": "Parts' 3D shapes report",
    "fit-report": "Casing fit report",
    "enclosure-3d": "Casing in 3D, laid open",
    "enclosure-assembled-3d": "Casing in 3D, put together",
    "base-step": "Back shell (STEP, for CAD)",
    "lid-step": "Front bezel (STEP, for CAD)",
    "base-stl": "Back shell (STL, for 3D printing)",
    "lid-stl": "Front bezel (STL, for 3D printing)",
    "assembly-step": "Whole casing with boards (STEP)",
    "enclosure-design": "Casing settings",
    "sourced-bom": "Parts list with prices and stock",
    "sourced-bom-csv": "Parts list with prices (spreadsheet)",
    "lcsc-map": "Assembly factory stock numbers",
    "fab-check": "Factory files check",
    "fab-notes": "Notes for the board factory",
    gerbers: "Board manufacturing files (Gerbers)",
    "component-evidence": "Parts checked against datasheets",
    layout: "Board design: part positions",
    "panel-render": "Picture of a panel of boards",
    bom: "Parts list",
    "assembly-bom": "Parts list for the factory",
    "fab-package": "Factory files package",
    "power-budget": "Power and battery report",
    design: "Circuit design (parts and connections)",
    brief: "Written report",
    "layout-build": "Board design settings",
  },
};

const ALL: Record<Locale, WordMaps> = { en, fr };
const raw = (s: string) => s.replace(/[-_]/g, " ");

/** The plain words in a language, with the lookups every screen uses. Unknown keys fall back to English, then to the raw key. */
export function words(locale: Locale) {
  const m = ALL[locale];
  const pick = (k: keyof Omit<WordMaps, "riskOf">, key: string) => m[k][key] ?? en[k][key];
  return {
    RUN_STATE: m.runState,
    planState: (s: string) => pick("planState", s) ?? raw(s),
    stepState: (s: string) => pick("stepState", s) ?? raw(s),
    runState: (s: string) => pick("runState", s) ?? raw(s),
    work: (d: string | null | undefined) => (d ? pick("work", d) ?? raw(d) : ""),
    risk: (r: string | null | undefined) => (r ? pick("risk", r) ?? m.riskOf(r) : ""),
    check: (k: string) => pick("check", k) ?? raw(k),
    result: (r: string) => pick("result", r) ?? r,
    fileName: (name: string) => { const suffix = name.split("/").pop() ?? name; return pick("file", suffix) ?? raw(suffix); },
  };
}
export type Words = ReturnType<typeof words>;
