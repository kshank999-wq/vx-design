import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchModelToPart } from "@vx/planning";
import { KICAD_FILE } from "@/lib/reference-kinds";

/** Part names a KiCad symbol or footprint file carries: the symbol and footprint names and the part-number fields. */
export function kicadNames(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\((?:symbol|footprint|module)\s+"?([^"\s()]+)"?/g)) out.add(m[1]!.replace(/^[^:]*:/, ""));
  for (const m of text.matchAll(/\(property\s+"(?:Value|MPN|Manufacturer_Part_Number|MANUFACTURER_PART_NUMBER|PartNumber|Part Number|MP)"\s+"([^"]+)"/g)) out.add(m[1]!);
  return [...out].slice(0, 50);
}

/**
 * Files nobody could place yet (a drawing with the part number only in its name, a KiCad symbol or footprint, a datasheet
 * whose text did not show the number) matched to a part by the part numbers in their name, their package or folder, or
 * inside (KiCad files), against the parts chosen and the To do list's open items. An item's part becomes a part with the
 * file attached, so the item ticks itself off. Returns one line per file placed.
 */
export async function matchUnplacedFiles(supabase: SupabaseClient, projectId: string): Promise<string[]> {
  const [{ data: files }, { data: parts }, { data: todo }] = await Promise.all([
    supabase.from("project_references").select("id, filename, kind, note, storage_path").eq("project_id", projectId).is("part_id", null)
      .in("kind", ["datasheet", "model_3d", "drawing", "other"]).limit(200),
    supabase.from("project_parts").select("id, mpn, manufacturer").eq("project_id", projectId),
    supabase.from("owner_file_tasks").select("mpn, manufacturer").eq("project_id", projectId).eq("status", "open").not("mpn", "is", null),
  ]);
  const known = (parts ?? []).map((p) => ({ id: p.id as string | null, mpn: p.mpn as string, manufacturer: p.manufacturer as string | null }));
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const t of todo ?? []) if (!known.some((k) => norm(k.mpn) === norm(t.mpn as string))) known.push({ id: null, mpn: t.mpn as string, manufacturer: t.manufacturer as string | null });
  const placed: string[] = [];
  for (const f of files ?? []) {
    if (/\.(zip|7z|rar|tar|gz|tgz|bz2|tbz2?|xz|txz)$/i.test(f.filename)) continue;
    if (f.kind === "other" && !KICAD_FILE.test(f.filename)) continue;
    let inside: string[] = [];
    if (KICAD_FILE.test(f.filename)) {
      const { data } = await supabase.storage.from("project-files").download(f.storage_path);
      if (data) inside = kicadNames(await data.text());
    }
    const pkg = /^From the package (.+)$/.exec(f.note ?? "")?.[1] ?? "";
    const p = matchModelToPart(f.filename, [...inside, pkg], known);
    if (!p) {
      if (KICAD_FILE.test(f.filename)) await supabase.rpc("note_part_file", { p_reference: f.id, p_note: "no part number of a listed part found in this KiCad file or its name" });
      continue;
    }
    const { error } = p.id
      ? await supabase.rpc("attach_reference_to_part", { p_reference: f.id, p_part: p.id })
      : await supabase.rpc("record_part_identification", { p_reference: f.id, p_mpn: p.mpn, p_manufacturer: p.manufacturer, p_role: p.mpn,
                                                             p_subsystem: "other", p_specs: [], p_summary: null });
    if (error) continue;
    await supabase.rpc("note_part_file", { p_reference: f.id, p_note: `matched to ${p.mpn}` });
    placed.push(`${f.filename} → ${p.mpn}`);
  }
  return placed;
}
