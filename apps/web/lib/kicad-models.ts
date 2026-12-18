import "server-only";
/** A KiCad footprint (library:name) that ships with KiCad 10 and has a 3D model. */
export interface KicadModel { footprint: string; how: string }

let index: { lib: string; name: string; key: string }[] | null = null;

async function load() {
  if (index) return index;
  const { default: list } = await import("./data/kicad10-3d-footprints");
  const out: { lib: string; name: string; key: string }[] = [];
  let lib = "";
  for (const line of list.split("\n")) {
    if (line.startsWith("#")) lib = line.slice(1);
    else if (line) out.push({ lib, name: line, key: line.toUpperCase() });
  }
  return (index = out);
}

const ORDERING = /(\((LF|SN|LF\)\(SN|\d{1,3})\))+$/i;

/** The part number without packaging/plating codes at its end, e.g. "B2B-PH-K-S(LF)(SN)" -> "B2B-PH-K-S", "FH12-30S-0.5SH(55)" -> "FH12-30S-0.5SH". */
export function mpnCore(mpn: string): string {
  let m = mpn.trim().toUpperCase();
  for (let i = 0; i < 3 && ORDERING.test(m); i++) m = m.replace(ORDERING, "");
  return m;
}

const tokens = (s: string) => s.split(/[^A-Z0-9]+/).filter(Boolean);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Footprint names that contain these tokens in order, each separated by at most a short joint (a dash, a dot, or one
 * letter such as Hirose's "DF12C3.0" for "DF12(3.0)"), ending at a word boundary. KiCad writes variable letters as "x"
 * ("USB4105-xx-A"): those match any token.
 */
function find(all: { lib: string; name: string; key: string }[], toks: string[]): { lib: string; name: string; key: string }[] {
  const re = new RegExp(`(^|[^A-Z0-9])${toks.map(esc).join("[^A-Z0-9]{0,2}[A-Z]?[^A-Z0-9]{0,1}")}(?![A-Z0-9])`);
  return all.filter((f) => re.test(f.key) || re.test(f.key.replace(/(^|[^A-Z0-9])X{1,3}(?=[^A-Z0-9]|$)/g, (_m, a) => `${a}${toks[toks.length - 2] ?? ""}`)));
}

/**
 * KiCad's own footprint with a 3D model for this part, when its name says it is that part: the part number (without
 * ordering codes) or, failing that, a shorter form of it of at least two pieces (a JST "B2B-PH-K-S" is KiCad's
 * "B2B-PH-K"), or the series in a long number (E-Switch "TL3342F160QG" is "TL3342"). With several matches, the one
 * naming the maker wins. Generic chip parts (fuses, resistors, capacitors, inductors) take KiCad's standard size.
 */
export async function kicadModelFor(mpn: string, manufacturer: string | null, hint?: { package?: string | null; description?: string | null }): Promise<KicadModel | null> {
  const all = await load();
  const core = mpnCore(mpn);
  const maker = (manufacturer ?? "").toUpperCase().split(/[^A-Z]+/).find((w) => w.length >= 3) ?? "";
  const pick = (hits: typeof all, how: string): KicadModel | null => {
    if (!hits.length) return null;
    const best = hits.find((h) => maker && h.key.includes(maker)) ?? (hits.length <= 3 ? hits[0] : null);
    return best ? { footprint: `${best.lib}:${best.name}`, how } : null;
  };
  // All digits (Molex "0436500400"): KiCad writes "43650-0400".
  if (/^\d{8,}$/.test(core)) {
    const d = core.replace(/^0+/, "");
    const hit = all.filter((f) => f.key.replace(/[^0-9]/g, "").includes(d) && f.key.includes(maker || "MOLEX"));
    return pick(hit, "the part number");
  }
  const t = tokens(core);
  for (let n = t.length; n >= Math.min(2, t.length); n--) {
    // A shorter form must keep most of the number (dropping a plating "-S" is fine; "ESP32-C6" for a WROOM module is not).
    if (n < t.length && (t.slice(0, n).join("").length < 6 || t.slice(0, n).join("").length < 0.75 * t.join("").length)) break;
    const r = pick(find(all, t.slice(0, n)), n === t.length ? "the part number" : `the part number's start (${t.slice(0, n).join("-")})`);
    if (r) return r;
  }
  const series = /^[A-Z]{1,4}\d{3,}/.exec(t[0] ?? "")?.[0];
  if (series && series !== t[0] && series.length >= 5) {
    const r = pick(find(all, [series]), `the series (${series})`);
    if (r) return r;
  }
  const size = /\b(0201|0402|0603|0805|1206|1210|1812|2010|2512)\b/.exec(hint?.package ?? "")?.[1];
  const kind = /fuse|ptc/i.test(hint?.description ?? "") ? "Fuse" : /resistor/i.test(hint?.description ?? "") ? "Resistor_SMD:R"
    : /capacitor/i.test(hint?.description ?? "") ? "Capacitor_SMD:C" : /inductor|ferrite/i.test(hint?.description ?? "") ? "Inductor_SMD:L" : null;
  if (size && kind) {
    const [lib, pre] = kind === "Fuse" ? ["Fuse", "Fuse"] : kind.split(":") as [string, string];
    const hit = all.find((f) => f.lib === lib && new RegExp(`^${pre.toUpperCase()}_${size}_\\d{4}METRIC$`).test(f.key));
    if (hit) return { footprint: `${hit.lib}:${hit.name}`, how: `KiCad's standard ${size} shape` };
  }
  return null;
}
