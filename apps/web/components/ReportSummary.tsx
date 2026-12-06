/**
 * The plain summary at the top of every report: one verdict, a few everyday sentences, and what to do next. The
 * technical tables follow underneath, unchanged. Each report type builds its summary from its own numbers (below), so the
 * words always match the detail.
 */
import { HelpTip } from "@/components/Help";
export type Level = "good" | "look" | "fix";
export interface Summary { level: Level; headline: string; points: string[]; todo: string }

const BADGE: Record<Level, string> = { good: "✓ Looks good", look: "! Worth a look", fix: "✕ Needs fixing" };
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** "1 part has" / "2 parts have". */
const nv = (k: number, one: string, many = `${one}s`) => `${n(k, one, many)} ${k === 1 ? "has" : "have"}`;

export function ReportSummary({ s }: { s: Summary }) {
  return (
    <div className={`report-summary rs-${s.level}`} data-testid="report-summary" data-level={s.level}>
      <div className="row tight wrap"><span className="rs-badge">{BADGE[s.level]}</span><HelpTip topic="reports" /><strong className="rs-headline">{s.headline}</strong></div>
      {s.points.length > 0 && <ul>{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
      <p className="rs-todo"><strong>What to do:</strong> {s.todo}</p>
    </div>
  );
}

/** The technical part of a report, under its own heading. */
export function TechHeading() {
  return <h3 className="rs-tech" id="technical-detail">The technical detail</h3>;
}

export function ercSummary(errors: number, warnings: number): Summary {
  return errors
    ? { level: "fix", headline: `The circuit drawing has ${n(errors, "wiring mistake")}.`, points: [
        "The wiring check found pins that are connected wrongly or not at all.",
        warnings ? `There are also ${n(warnings, "note")}, which are usually harmless.` : ""].filter(Boolean),
        todo: "Nothing yourself: the design agent fixes these when the step is tried again. If it keeps failing, send the step back with a note." }
    : { level: warnings ? "look" : "good", headline: "The circuit drawing is wired correctly.", points: [
        "Every pin is connected the way the parts expect: no shorts, no loose wires.",
        warnings ? `${n(warnings, "small note")} below, usually harmless (for example a pin left unused on purpose).` : ""].filter(Boolean),
        todo: "Nothing: this check passed." };
}

export function drcSummary(errors: number, warnings: number, unrouted: number, parity: number): Summary {
  if (unrouted || errors || parity) {
    return { level: "fix", headline: "The board design isn't finished yet.", points: [
      unrouted ? `${n(unrouted, "connection")} still to be drawn as copper tracks.` : "",
      errors ? `${n(errors, "place")} where tracks or parts are too close together for the factory.` : "",
      parity ? `${n(parity, "difference")} between the board and the circuit drawing.` : ""].filter(Boolean),
      todo: "Nothing yourself: the design agent keeps working on it. A board can't be ordered until this is clear." };
  }
  return { level: warnings ? "look" : "good", headline: "The board design follows the factory's rules.", points: [
    "Every connection is drawn as copper, nothing is too close together, and the board matches the circuit drawing.",
    warnings ? `${n(warnings, "small note")}, usually cosmetic (for example text near a pad).` : ""].filter(Boolean),
    todo: "Nothing: this check passed." };
}

export function modelsSummary(found: number, total: number): Summary {
  const missing = total - found;
  return { level: missing ? "look" : "good",
    headline: missing ? `${found} of ${total} parts have a 3D shape; ${missing} ${missing === 1 ? "doesn't" : "don't"}.` : `All ${total} parts have a 3D shape.`,
    points: ["The 3D shapes are used to check the parts fit inside the casing and to draw the 3D pictures.",
      "They are standard shapes for each package size, not the maker's exact model: tall parts and connectors are worth checking against the datasheet."],
    todo: missing ? "For a part without a shape, download the maker's STEP file (see To do) so the casing check can include it." : "Nothing." };
}

export function fabSummary(drcOk: boolean, gerbersOk: boolean, assemblyOk: boolean, lcscMissing: number, w: number, h: number, layers: number): Summary {
  const ok = drcOk && gerbersOk && assemblyOk;
  return { level: !ok ? "fix" : lcscMissing ? "look" : "good",
    headline: ok ? "The factory files are complete and match the board." : "The factory files have a problem and shouldn't be ordered yet.",
    points: [`The board is ${w} × ${h} mm with ${layers} copper layers.`,
      drcOk ? "The board passed its layout rules check." : "The board still fails its layout rules check.",
      gerbersOk ? "The manufacturing files were read back by a separate program and match the board." : "The manufacturing files don't match the board.",
      assemblyOk ? "The parts list and the part positions match the board." : "The parts list or the part positions don't match the board.",
      lcscMissing ? `${nv(lcscMissing, "part")} no stock number at the assembly factory yet, so ${lcscMissing === 1 ? "it" : "they"} can't be fitted there automatically.` : ""].filter(Boolean),
    todo: ok ? "Check the order card below, then upload the files to the board factory's site when you're ready. VX Design never places orders for you."
      : "Nothing yourself: the step needs to run again once the board passes its checks." };
}

export function bomSummary(c: { lines: number; sourced: number; errors: number; warnings: number }, perBoard: string | null, boards: number | null, live: boolean,
  atScale?: { boards: number; perBoard: string } | null): Summary {
  const missing = c.lines - c.sourced;
  return { level: c.errors || missing ? "fix" : c.warnings || !live ? "look" : "good",
    headline: missing ? `${c.sourced} of ${c.lines} parts were found in stock; ${missing} weren't.` : `All ${c.lines} parts were found in stock.`,
    points: [perBoard ? `The parts for one board cost about ${perBoard}${boards && boards > 1 ? ` when you build ${boards}` : ""}${atScale ? `, or about ${atScale.perBoard} each when you build ${atScale.boards.toLocaleString("en-US")}` : ""}; shipping, duty and assembly come on top.` : "",
      live ? "Prices and stock are live from the parts suppliers and change daily." : "These are made-up example prices: no parts supplier was connected when this was made.",
      c.warnings ? `${nv(c.warnings, "part")} a note (for example, nearly out of stock or being discontinued).` : ""].filter(Boolean),
    todo: missing || c.errors ? "Nothing yourself: the step tries other suppliers or similar parts when it runs again."
      : "Check prices again just before you order; nothing else is needed." };
}

export function fitSummary(ok: boolean, collisions: number, problems: number, warnings: number, checked: number, total: number, size: string): Summary {
  return { level: !ok || collisions || problems ? "fix" : warnings || checked < total ? "look" : "good",
    headline: ok && !collisions ? "Everything fits inside the casing." : `The parts don't fit yet${collisions ? `: ${n(collisions, "part")} touch the casing` : ""}.`,
    points: [`The casing is ${size} on the outside.`,
      `${checked} of ${total} parts were checked against their 3D shapes${checked < total ? "; the rest have no shape yet" : ""}.`,
      problems ? `${n(problems, "problem")} to fix (listed below).` : "",
      warnings ? `${n(warnings, "note")} worth reading (listed below).` : ""].filter(Boolean),
    todo: !ok || collisions || problems ? "Nothing yourself: the design agent adjusts the casing when the step runs again."
      : "Turn the 3D view to see how it goes together. If the size or shape isn't what you want, say so in the chat." };
}

export function evidenceSummary(c: Record<string, number>): Summary {
  const unv = c.unverified ?? 0, part = c.partial ?? 0;
  return { level: unv ? "look" : part ? "look" : "good",
    headline: unv ? `${n(unv, "part")} couldn't be confirmed against a datasheet.` : "The chosen parts match their datasheets.",
    points: [`${c.verified ?? 0} confirmed, ${part} partly confirmed, ${unv} not confirmed, ${c.generic ?? 0} standard parts (resistors and the like) that need no datasheet.`,
      "Confirmed means the maker's datasheet was downloaded and the part number and the ratings the design relies on were found in it."],
    todo: unv ? "If you have the datasheet for a part that wasn't confirmed, add it on Inputs: the next try uses it." : "Nothing." };
}

export function powerSummary(errors: number, warnings: number, runtime: { hours: number | null; label: string }[], days: number | null): Summary {
  const best = runtime.filter((r) => r.hours !== null);
  return { level: errors ? "fix" : warnings ? "look" : "good",
    headline: errors ? `The power design has ${n(errors, "problem")} to fix.` : "The power design works on paper.",
    points: [errors ? "Something would draw more than it can supply, or run too hot (listed below)." : "Every part gets the voltage it needs, nothing is overloaded, and nothing runs too hot, even with a low battery on a hot day.",
      best.length ? `On one battery charge: ${best.map((r) => `about ${Math.round(r.hours! * 10) / 10} hours ${r.label.toLowerCase()}`).join(", ")}${days ? `, or about ${days} day${days === 1 ? "" : "s"} of normal use` : ""}.` : "",
      warnings ? `${n(warnings, "note")} worth reading (listed below).` : ""].filter(Boolean),
    todo: errors ? "Nothing yourself: the design agent fixes these when the step runs again." : "If the battery life isn't enough, say so in the chat: a bigger battery or lower-power parts can be chosen." };
}
