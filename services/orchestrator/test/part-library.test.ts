import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partLibraryNote, preparePartLibrary } from "../src/part-library.ts";
import type { WorkerDb } from "../src/db.ts";

const SYM = `(kicad_symbol_lib (version 20220914) (generator kicad_symbol_editor)
  (symbol "DM1AA-SF-PEJ(82)" (in_bom yes) (on_board yes)
    (property "Reference" "J" (at 0 0 0))
    (symbol "DM1AA-SF-PEJ(82)_1_1"
      (pin bidirectional line (at 0 0 0) (length 2.54) (name "DAT2" (effects (font (size 1 1)))) (number "1" (effects (font (size 1 1)))))
      (pin power_in line (at 0 0 0) (length 2.54) (name "VDD" (effects (font (size 1 1)))) (number "4" (effects (font (size 1 1)))))
    )
  )
)`;
const FP = `(footprint "HIROSE_DM1AA" (version 20221018) (generator pcbnew) (layer "F.Cu")
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))
  (pad "4" smd rect (at 1 0) (size 1 1) (layers "F.Cu"))
  (model "C:/Users/someone/Downloads/DM1AA.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
)`;

function fakeDb(files: Record<string, string>): WorkerDb {
  return {
    partLibraryFiles: async () => Object.keys(files).map((f) => ({ filename: f, storage_path: f, mpn: "DM1AA-SF-PEJ(82)", manufacturer: "Hirose" })),
    downloadBytes: async (p: string) => new TextEncoder().encode(files[p]!),
  } as unknown as WorkerDb;
}

test("the makers' KiCad files become one project library, footprints pointed at the part's STEP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vx-partlib-"));
  const lib = await preparePartLibrary(fakeDb({ "DM1AA.kicad_sym": SYM, "DM1AA-SF-PEJ(82).kicad_mod": FP, "DM1AA_3d.STEP": "ISO-10303-21;" }), "p", dir);
  assert.ok(lib);
  assert.equal(lib.parts.length, 1);
  const p = lib.parts[0]!;
  assert.deepEqual(p.symbols.map((s) => s.name), ["DM1AA-SF-PEJ(82)"]);
  assert.match(p.symbols[0]!.pins, /1 DAT2 \(bidirectional\), 4 VDD \(power_in\)/);
  assert.deepEqual(p.footprints, [{ name: "DM1AA-SF-PEJ_82_", pads: 2 }]);
  const symText = await readFile(join(dir, "VX_Parts.kicad_sym"), "utf8");
  assert.match(symText, /^\t\(symbol "DM1AA-SF-PEJ\(82\)"/m);   // what the engine's index reads
  const fp = await readFile(join(dir, "VX_Parts.pretty", "DM1AA-SF-PEJ_82_.kicad_mod"), "utf8");
  assert.match(fp, /^\(footprint "DM1AA-SF-PEJ_82_"/);
  assert.doesNotMatch(fp, /Downloads/);
  assert.match(fp, /\(model "\$\{KIPRJMOD\}\/3dmodels\/DM1AA_3d\.step"/);
  assert.deepEqual(await readdir(join(dir, "3dmodels")), ["DM1AA_3d.step"]);
  assert.match(partLibraryNote(lib.parts), /symbol VX_Parts:DM1AA-SF-PEJ\(82\).*footprint VX_Parts:DM1AA-SF-PEJ_82_ \(2 pads\)/);
});

test("no KiCad files: no library (STEP alone goes through the model check)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vx-partlib-"));
  assert.equal(await preparePartLibrary(fakeDb({ "x.step": "ISO-10303-21;" }), "p", dir), null);
});
