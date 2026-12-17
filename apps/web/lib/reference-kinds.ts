/** Kinds of project files and statuses, shared by server pages and browser components. */
export const REFERENCE_KINDS: [string, string][] = [
  ["mockup", "Mock-up"], ["sketch", "Sketch"], ["render", "Render"], ["photo", "Photo"], ["drawing", "Drawing"],
  ["prior_design", "Prior design (other tool or engineer)"], ["datasheet", "Datasheet"], ["model_3d", "3D model (STEP or STL)"], ["other", "Other"],
];
/** What "Mock-ups and references" takes: pictures of how the product looks. */
export const VISUAL_KINDS = REFERENCE_KINDS.filter(([k]) => ["mockup", "sketch", "render", "photo", "drawing", "other"].includes(k));
/** Files attached to a chosen part. */
export const PART_FILE_KINDS = REFERENCE_KINDS.filter(([k]) => ["datasheet", "model_3d", "drawing", "other"].includes(k));
/** A part file's kind from its name: STEP is a 3D model, PDF a datasheet, an image or DXF a drawing. */
export function partFileKind(name: string): string {
  if (/\.(step|stp|stl|igs|iges|wrl|x_t|x_b|3mf|obj)$/i.test(name)) return "model_3d";
  if (looksLikeDrawing(name)) return "drawing";
  if (/\.pdf$/i.test(name)) return "datasheet";
  if (/\.(png|jpe?g|webp|gif|dxf)$/i.test(name)) return "drawing";
  return "other";
}
export const PART_STATUS: [string, string][] = [
  ["candidate", "Candidate"], ["selected", "Selected"], ["designed", "Designed in (schematic)"], ["laid_out", "Laid out (PCB)"],
  ["verified", "Verified (tested)"], ["rejected", "Rejected"],
];
export const ITEM_STATUS_LABEL: Record<string, string> = {
  considered: "Considered", selected: "Selected", designed: "Designed", laid_out: "Laid out", verified: "Verified", rejected: "Rejected", open: "Open question",
};

/** KiCad library files a part package (SnapMagic, Ultra Librarian, the maker's site) usually carries. */
export const KICAD_FILE = /\.(kicad_sym|kicad_mod)$/i;
/** A PDF whose name says it is a mechanical drawing (the maker's "_2d" outline, a "drawing" or "dimensions" sheet). */
export function looksLikeDrawing(name: string): boolean {
  return /\.pdf$/i.test(name) && /(^|[^a-z0-9])(2d|drawing|dwg|outline|dimensions?|mech(anical)?)([^a-z0-9]|$)/i.test(name.replace(/\.pdf$/i, ""));
}

/**
 * What a file in a part folder is and what the design work does with it, said in plain words (the upload list and the
 * To do page): "used" files are stored and attached to their part; the rest are named with the reason they are left out.
 */
export function partFileRole(name: string): { type: string; used: boolean; how: string } {
  const n = name.toLowerCase();
  if (/\.(step|stp)$/.test(n)) return { type: "3D model (STEP)", used: true, how: "attached to its part; every design step sees it with the part (shape and size for the board and enclosure)" };
  if (/\.(stl|igs|iges|wrl|x_t|x_b)$/.test(n)) return { type: "3D model", used: true, how: "attached to its part; a STEP file is better when there is one" };
  if (n.endsWith(".kicad_sym")) return { type: "KiCad symbol", used: true, how: "attached to its part and listed for the design steps; the schematic is still drawn from KiCad's installed library" };
  if (n.endsWith(".kicad_mod")) return { type: "KiCad footprint", used: true, how: "attached to its part and listed for the design steps; the board is still drawn from KiCad's installed library" };
  if (looksLikeDrawing(name)) return { type: "Mechanical drawing", used: true, how: "attached to its part for sizes and mounting positions" };
  if (/\.(pdf|docx|txt|md)$/.test(n)) return { type: "Datasheet", used: true, how: "read for the part number, pins and ratings, and attached to its part" };
  if (/\.(png|jpe?g|webp|gif|dxf)$/.test(n)) return { type: "Drawing (picture)", used: true, how: "kept with the part for sizes" };
  if (n.endsWith(".blend") || n.endsWith(".blend1")) return { type: "Blender model", used: false, how: "not used: Blender files are not engineering models; upload the STEP file instead" };
  if (/\.(kicad_pcb|kicad_sch|kicad_pro)$/.test(n)) return { type: "KiCad design", used: false, how: "not used here: a whole KiCad design goes under Prior work" };
  if (/\.(lib|dcm|bxl|bin|epw)$/.test(n)) return { type: "Library for another CAD tool", used: false, how: "not used: choose the KiCad (v6 or newer) download, which has .kicad_sym and .kicad_mod files" };
  if (/\.(html?|url|ini|log|json|xml)$/.test(n) || n.startsWith(".") || n === "thumbs.db") return { type: "Package extra", used: false, how: "not needed" };
  return { type: "Other file", used: false, how: "not used: not a datasheet, 3D model or KiCad library file" };
}
