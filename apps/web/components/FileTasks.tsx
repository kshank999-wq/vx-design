import type { SupabaseClient } from "@supabase/supabase-js";

/** Brings the to-do list up to date: ticks off items whose file was uploaded, adds the boards' important parts. */
export async function refreshFileTasks(supabase: SupabaseClient, projectId: string) {
  await supabase.rpc("refresh_owner_file_tasks", { p_project: projectId });
  await addFromDesigns(supabase, projectId);
}

/**
 * The parts whose real shape decides whether the casing fits: connectors, switches and buttons, the battery, the display,
 * modules, card slots, relays and buzzers. Parts in standard packages (resistors, capacitors, chips in SOT/SOIC/QFN/BGA,
 * crystals, LEDs) already get accurate 3D models from KiCad's library, so they are not on the list.
 */
const FIT_LIB = /^(Connector|Button_Switch|Battery|Display|Module|RF_Module|Buzzer_Beeper|Relay|Fuse|Jumper|TerminalBlock|Camera|Audio_Module|Sensor_Audio|Converter_DCDC|Transformer)/i;
const STANDARD_LIB = /^(Package_|Resistor_|Capacitor_|Inductor_|Diode_|Crystal|Oscillator|LED_SMD|Fiducial|TestPoint|MountingHole|Ferrite)/i;
const FIT_REF = /^(J|CN|P|SW|S|BT|DS|LCD|MOD|M|K|BZ|LS|MIC)\d/;
function isFitPart(c: { ref: string; footprint?: string; purpose?: string }): boolean {
  const lib = (c.footprint ?? "").split(":")[0] ?? "";
  if (FIT_LIB.test(lib)) return true;
  if (STANDARD_LIB.test(lib)) return false;
  return FIT_REF.test(c.ref) || /\b(module|display|screen|camera|battery|connector|switch|button|card slot|socket)\b/i.test(c.purpose ?? "");
}

async function addFromDesigns(supabase: SupabaseClient, projectId: string) {
  const { data: rows } = await supabase.from("artifact_versions").select("storage_path, created_at, artifacts(name)")
    .eq("project_id", projectId).eq("status", "committed").order("created_at", { ascending: false }).limit(800);
  const seen = new Set<string>();
  const designs = (rows ?? []).filter((r) => {
    const name = (r.artifacts as unknown as { name: string } | null)?.name ?? "";
    if (!name.endsWith("/design") || seen.has(name)) return false;
    seen.add(name);
    return true;
  }).slice(0, 12);
  const items = new Map<string, Record<string, string>>();
  const standard = new Set<string>();
  for (const d of designs) {
    const { data: blob } = await supabase.storage.from("project-files").download(d.storage_path);
    if (!blob) continue;
    let json: { components?: { ref: string; value?: string; footprint?: string; mpn?: string | null; manufacturer?: string | null; purpose?: string; datasheet?: string | null }[] } | null = null;
    try { json = JSON.parse(await blob.text()); } catch { continue; }
    for (const c of json?.components ?? []) {
      if (!c.mpn) continue;
      const key = c.mpn.toLowerCase();
      if (!isFitPart(c)) { standard.add(key); continue; }
      if (items.has(key)) continue;
      items.set(key, {
        kind: "3d_model", mpn: c.mpn, manufacturer: c.manufacturer ?? "",
        title: `Get the 3D model (STEP file) for ${c.mpn}${c.manufacturer ? ` by ${c.manufacturer}` : ""}`,
        why: `${c.ref}${c.purpose ? ` (${c.purpose})` : ""}: its real shape decides how the casing fits around it (openings, height, clearance).`,
        where_to_look: (c.datasheet ? `Start from the part's page: ${c.datasheet} . ` : "") + "The manufacturer's product page for this part number, usually under Downloads, CAD models or 3D (STEP); choose STEP AP214. Distributors such as DigiKey and Mouser also link it under \"CAD models\".",
      });
    }
  }
  if (items.size) await supabase.rpc("add_owner_file_tasks", { p_project: projectId, p_items: [...items.values()].slice(0, 60) });
  // Earlier 3D-model to-dos for standard-package parts are closed: KiCad's own models are accurate for them.
  const closeable = [...standard].filter((k) => !items.has(k));
  if (closeable.length) {
    const { data: open } = await supabase.from("owner_file_tasks").select("id, mpn").eq("project_id", projectId).eq("kind", "3d_model").eq("status", "open").is("task_id", null);
    const ids = (open ?? []).filter((t) => t.mpn && closeable.includes(t.mpn.toLowerCase())).map((t) => t.id);
    if (ids.length) await supabase.from("owner_file_tasks").update({ status: "not_needed", closed_at: new Date().toISOString() }).in("id", ids);
  }
}
