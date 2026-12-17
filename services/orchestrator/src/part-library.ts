/**
 * The project's part library: the makers' KiCad symbols and footprints (and STEP models) the owner uploaded and attached
 * to parts, gathered for one run into a KiCad library the engine reads next to KiCad's own (VX_PART_LIB_DIR):
 *   VX_Parts.kicad_sym   every uploaded symbol, one library
 *   VX_Parts.pretty/     every uploaded footprint, its 3D model pointed at the part's STEP file when there is one
 *   3dmodels/            the STEP files
 * The designs that use it carry these files inside their KiCad project, so the project opens and builds anywhere.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkerDb } from "./db.ts";

export const PART_LIB = "VX_Parts";

export interface LibraryPart {
  mpn: string;
  manufacturer: string | null;
  symbols: { name: string; pins: string }[];
  footprints: { name: string; pads: number }[];
  step: string | null;
}

/** Top-level s-expressions "(<head> ...)" at depth 1 of a file, with their text. */
export function topLevel(text: string, headWord: string): string[] {
  const out: string[] = [];
  let depth = 0, start = -1, inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === "(") {
      depth++;
      if (depth === 2 && text.startsWith(`(${headWord}`, i) && /\s/.test(text[i + headWord.length + 1] ?? "")) start = i;
    } else if (c === ")") {
      if (depth === 2 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
      depth--;
    }
  }
  return out;
}

const nameOf = (block: string) => { const m = /^\(\w+\s+(?:"((?:[^"\\]|\\.)*)"|([^"\s()]+))/.exec(block); return m ? (m[1] ?? m[2] ?? null) : null; };
const safe = (s: string) => s.replace(/[^\w.+-]+/g, "_");

/** "1 VCC, 2 GND, ..." from a symbol's pins, for the designer. */
function pinList(block: string): string {
  const pins = [...block.matchAll(/\(pin\s+(\w+)\s+\w+[\s\S]*?\(name\s+"([^"]*)"[\s\S]*?\(number\s+"([^"]*)"/g)]
    .map((m) => `${m[3]} ${m[2] || "~"} (${m[1]})`);
  return [...new Set(pins)].slice(0, 120).join(", ");
}

/** The footprint with its 3D model pointed at the part's STEP (inside the project), or with no model when there is none. */
function withModel(fp: string, step: string | null): string {
  // Remove every (model ...) block: their paths point at the maker's or the downloader's own folders.
  let out = "", i = 0;
  while (i < fp.length) {
    const at = fp.indexOf("(model ", i);
    if (at < 0) { out += fp.slice(i); break; }
    out += fp.slice(i, at);
    let depth = 0, j = at, inStr = false;
    for (; j < fp.length; j++) {
      const c = fp[j];
      if (inStr) { if (c === "\\") j++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === "(") depth++; else if (c === ")" && --depth === 0) break;
    }
    i = j + 1;
  }
  if (!step) return out;
  const model = `\n  (model "\${KIPRJMOD}/3dmodels/${step}"\n    (offset (xyz 0 0 0))\n    (scale (xyz 1 1 1))\n    (rotate (xyz 0 0 0))\n  )\n`;
  return out.replace(/\)\s*$/, `${model})\n`);
}

/**
 * Writes the project's part library into `dir` and says which parts it covers. Null when the owner attached no KiCad
 * symbol or footprint to any part (STEP files alone change nothing here: those go through the model check).
 */
export async function preparePartLibrary(db: WorkerDb, projectId: string, dir: string): Promise<{ dir: string; parts: LibraryPart[] } | null> {
  const files = await db.partLibraryFiles(projectId);
  if (!files.some((f) => /\.(kicad_sym|kicad_mod)$/i.test(f.filename))) return null;
  await mkdir(join(dir, `${PART_LIB}.pretty`), { recursive: true });
  await mkdir(join(dir, "3dmodels"), { recursive: true });
  const parts = new Map<string, LibraryPart>();
  const part = (f: { mpn: string; manufacturer: string | null }) => {
    const p = parts.get(f.mpn) ?? { mpn: f.mpn, manufacturer: f.manufacturer, symbols: [], footprints: [], step: null };
    parts.set(f.mpn, p);
    return p;
  };
  // STEP files first, so each part's footprint can point at its model.
  for (const f of files.filter((x) => /\.(step|stp)$/i.test(x.filename))) {
    const p = part(f);
    if (p.step) continue;
    const name = safe(f.filename.replace(/\.(step|stp)$/i, ".step"));
    await writeFile(join(dir, "3dmodels", name), await db.downloadBytes(f.storage_path));
    p.step = name;
  }
  const symbols = new Map<string, string>();
  let version = 20211014;
  for (const f of files.filter((x) => /\.kicad_sym$/i.test(x.filename))) {
    const text = new TextDecoder().decode(await db.downloadBytes(f.storage_path));
    version = Math.max(version, Number(/\(version\s+(\d+)\)/.exec(text)?.[1] ?? 0));
    const p = part(f);
    for (const block of topLevel(text, "symbol")) {
      const name = nameOf(block);
      if (!name || symbols.has(name)) continue;
      // Always quoted, as KiCad 6+ writes it (the engine's index reads quoted names).
      symbols.set(name, block.replace(/^\(symbol\s+(?:"(?:[^"\\]|\\.)*"|[^"\s()]+)/, `(symbol ${JSON.stringify(name)}`));
      if (!/\(extends\s/.test(block) || /\(pin\s/.test(block)) p.symbols.push({ name, pins: pinList(block) });
    }
  }
  if (symbols.size) {
    await writeFile(join(dir, `${PART_LIB}.kicad_sym`),
      `(kicad_symbol_lib\n\t(version ${version})\n\t(generator "vx_design")\n${[...symbols.values()].map((b) => `\t${b}`).join("\n")}\n)\n`);
  }
  for (const f of files.filter((x) => /\.kicad_mod$/i.test(x.filename))) {
    const p = part(f);
    const name = safe(f.filename.replace(/\.kicad_mod$/i, ""));
    if (p.footprints.some((x) => x.name === name)) continue;
    const text = new TextDecoder().decode(await db.downloadBytes(f.storage_path));
    // KiCad names a footprint by its file; the name inside is made the same.
    const fixed = withModel(text.replace(/^\s*\((footprint|module)\s+("[^"]*"|\S+)/, `($1 "${name}"`), p.step);
    await writeFile(join(dir, `${PART_LIB}.pretty`, `${name}.kicad_mod`), fixed);
    p.footprints.push({ name, pads: new Set([...text.matchAll(/\(pad\s+"?([^"\s)]*)"?/g)].map((m) => m[1]).filter(Boolean)).size });
  }
  const covered = [...parts.values()].filter((p) => p.symbols.length || p.footprints.length);
  return covered.length ? { dir, parts: covered } : null;
}

/** What the circuit designer is told: use the maker's symbol and footprint for these parts. */
export function partLibraryNote(parts: LibraryPart[]): string {
  return `The owner supplied the makers' own KiCad files for these parts (library "${PART_LIB}"). For each part below, use its ` +
    `"${PART_LIB}:..." symbol and footprint exactly as named, with the symbol's own pin numbers, instead of a generic one:\n` +
    parts.map((p) => `- ${p.mpn}${p.manufacturer ? ` (${p.manufacturer})` : ""}: ` +
      [p.symbols.map((s) => `symbol ${PART_LIB}:${s.name}${s.pins ? ` (pins: ${s.pins})` : ""}`).join("; "),
       p.footprints.map((f) => `footprint ${PART_LIB}:${f.name} (${f.pads} pads)`).join("; ")].filter(Boolean).join("; ") +
      (p.symbols.length ? "" : " (no symbol supplied: use a fitting KiCad symbol whose pin numbers match this footprint's pads)")).join("\n");
}
