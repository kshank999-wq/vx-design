/**
 * Plain words for everything VX Design shows: one place for the names of step states, run states, kinds of work, checks
 * and files, so every screen says the same thing in everyday language (and the site can be translated from here later).
 * The technical term stays available as `technical` for a tooltip or "technical details".
 */

/** Where a step stands. */
export const STEP_STATE: Record<string, string> = {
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
};
export const stepState = (s: string) => STEP_STATE[s] ?? s.replace(/_/g, " ");

/** Where a run stands. */
export const RUN_STATE: Record<string, string> = {
  pending: "Starting",
  running: "Working",
  paused: "Paused",
  completed: "Finished",
  stopped: "Stopped: needs you",
  failed: "Stopped with a problem",
  canceled: "Cancelled",
};
export const runState = (s: string) => RUN_STATE[s] ?? s.replace(/_/g, " ");

/** The kind of work a step does. */
export const WORK: Record<string, string> = {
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
};
export const work = (d: string | null | undefined) => (d ? WORK[d] ?? d.replace(/_/g, " ") : "");

/** How much could go wrong with a step. */
export const RISK: Record<string, string> = {
  low: "low risk",
  medium: "some risk",
  high: "high risk",
  critical: "critical: needs the owner",
};
export const risk = (r: string | null | undefined) => (r ? RISK[r] ?? `${r} risk` : "");

/** The automatic checks VX Design runs on a result. */
export const CHECK: Record<string, string> = {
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
};
export const check = (k: string) => CHECK[k] ?? k.replace(/_/g, " ");

/** What a check concluded. */
export const RESULT: Record<string, string> = { pass: "passed", warning: "passed with notes", fail: "failed", error: "could not run", skipped: "not run" };
export const result = (r: string) => RESULT[r] ?? r;

/** The files steps make, by the last part of their name. */
export const FILE: Record<string, string> = {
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
};
export const fileName = (name: string) => {
  const suffix = name.split("/").pop() ?? name;
  return FILE[suffix] ?? suffix.replace(/[-_]/g, " ");
};
