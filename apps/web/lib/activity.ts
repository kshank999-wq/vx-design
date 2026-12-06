/**
 * The workers' log lines, said in plain sentences for the activity feed. Returns null for lines that only matter to
 * engineers (internal sub-steps, stored scratch files, AI calls, which also carry our cost and must never reach a
 * customer). Anything not recognised is shown as written, so nothing important is lost.
 */
import { words } from "./words";

// The activity lines are worded in English for now (see the plan doc); step states use the shared words.
const { stepState } = words("en");

export interface PlainLine { text: string; tone: "info" | "progress" | "good" | "problem" }

const n = (s: string | undefined) => Number(s ?? 0);
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

const RULES: [RegExp, (m: RegExpMatchArray) => PlainLine | null][] = [
  // Noise: internal sub-steps, scratch files, AI calls (with cost).
  [/^step [\w:-]+: (started|done|reused from checkpoint)$/, () => null],
  [/^stored .+ as scratch version$/, () => null],
  [/^model call \(/, () => null],

  [/^starting attempt (\d+) of /, (m) => ({ text: n(m[1]) > 1 ? `Started again (try ${m[1]})` : "Started", tone: "info" })],
  [/^resuming attempt (\d+) of .* from checkpoint/, () => ({ text: "Carried on where it left off", tone: "info" })],
  [/^finished: task is complete/, () => ({ text: "Finished", tone: "good" })],
  [/^finished: task is awaiting_approval/, () => ({ text: "Finished: waiting for your OK", tone: "good" })],
  [/^finished: task is (\w+)/, (m) => ({ text: `Finished: ${stepState(m[1]!).toLowerCase()}`, tone: "info" })],
  [/^yielded at checkpoint/, () => ({ text: "Stopped here for now: the run was paused or stopped", tone: "info" })],

  [/^layout round (\d+): (\d+) problem\(s\) at routing/, (m) => ({ text: `Board design, try ${m[1]}: ${plural(n(m[2]), "connection")} still to fix`, tone: "progress" })],
  [/^layout round (\d+): (\d+) problem\(s\) at drc/, (m) => ({ text: `Board design, try ${m[1]}: ${plural(n(m[2]), "spacing problem")} to fix`, tone: "progress" })],
  [/^layout round (\d+): (\d+) problem\(s\) at (\w+)/, (m) => ({ text: `Board design, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^layout round (\d+): routed, DRC (\d+) errors/, (m) => ({ text: n(m[2]) ? `Board fully connected; ${plural(n(m[2]), "spacing problem")} left` : "Board fully connected and passes the layout rules check", tone: n(m[2]) ? "progress" : "good" })],
  [/^laying out (\d+) components/, (m) => ({ text: `Placing ${m[1]} parts on the board`, tone: "info" })],
  [/^kept the last attempt's board/, () => ({ text: "Kept the last board so it can be finished by hand", tone: "info" })],

  [/^enclosure round (\d+): (\d+) problem\(s\) at fit/, (m) => ({ text: `Casing, try ${m[1]}: ${plural(n(m[2]), "fit problem")} to fix`, tone: "progress" })],
  [/^enclosure round (\d+): (\d+) problem\(s\)/, (m) => ({ text: `Casing, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^no routed board upstream yet/, () => ({ text: "No finished board yet, so the casing outline was drawn from the planned sizes", tone: "info" })],

  [/^design round (\d+): passes/, () => ({ text: "The circuit drawing passes its checks", tone: "good" })],
  [/^design round (\d+): (\d+) problem\(s\)/, (m) => ({ text: `Circuit drawing, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^component evidence: (\d+) verified, (\d+) partial, (\d+) unverified/, (m) => ({ text: `Parts checked against their datasheets: ${m[1]} confirmed, ${m[2]} partly, ${m[3]} not yet`, tone: "info" })],
  [/^power tree round (\d+): (\d+) error\(s\)/, (m) => ({ text: n(m[2]) ? `Power and battery, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix` : "Power and battery calculation works out", tone: n(m[2]) ? "progress" : "good" })],
  [/^analysis round (\d+): computes/, () => ({ text: "The calculations work out", tone: "good" })],
  [/^analysis round (\d+): (\d+)/, (m) => ({ text: `Calculations, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^sourced (\d+) of (\d+) line/, (m) => ({ text: `Found prices and stock for ${m[1]} of ${m[2]} parts`, tone: n(m[1]) === n(m[2]) ? "good" : "progress" })],

  [/every provider failed/, () => ({ text: "Couldn't look up some parts: the parts services didn't answer", tone: "problem" })],
  [/the reply did not match the expected format/, () => ({ text: "The design agent's answer was incomplete; it tries again", tone: "problem" })],
  [/the model declined/, () => ({ text: "The design agent declined to answer this; it tries again", tone: "problem" })],
  [/^failed: board layout still has (\d+) problem/, (m) => ({ text: `Couldn't finish the board: ${plural(n(m[1]), "problem")} left after every try`, tone: "problem" })],
  [/^failed: enclosure still has (\d+) problem/, (m) => ({ text: `Couldn't finish the casing: ${plural(n(m[1]), "problem")} left after every try`, tone: "problem" })],
  [/^failed: (.*)/, (m) => ({ text: `Couldn't finish: ${m[1]!.slice(0, 140)}`, tone: "problem" })],
  [/^error: (.*)/, (m) => ({ text: `Something went wrong: ${m[1]!.slice(0, 140)}`, tone: "problem" })],
];

/** Money amounts and model names: costs and suppliers stay internal. */
const INTERNAL = /\$\s?\d|claude-|\btokens?\b/i;

export function plainLog(message: string, level: string): PlainLine | null {
  let line: PlainLine | null = null;
  const rule = RULES.find(([re]) => re.test(message));
  if (rule) line = rule[1](message.match(rule[0])!);
  else line = { text: message.slice(0, 160), tone: level === "error" ? "problem" : level === "warn" ? "progress" : "info" };
  if (line && INTERNAL.test(line.text)) {
    return line.tone === "problem" ? { text: "Couldn't finish this try (the details are in the step's report)", tone: "problem" } : null;
  }
  return line;
}
