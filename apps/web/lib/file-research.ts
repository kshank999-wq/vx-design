import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchIdentity, type PartRecord } from "@vx/integrations";
import { configured } from "@/lib/part-lookup";
import { kicadModelFor, mpnCore, type KicadModel } from "@/lib/kicad-models";
import { POLICIES, uploadProblem } from "@/lib/uploads";

/** One distributor's answer for a To do item's part. */
export interface Found {
  provider: string; mpn: string; manufacturer: string; description: string | null; lifecycle: string;
  datasheetUrl: string | null; productUrl: string | null; has3d: boolean; cadUrl: string | null;
  package?: string | null;
  /** The distributor's own offer with the most stock: price for 1 and 100 pieces, stock, its order number. */
  price?: { sku: string | null; stock: number | null; currency: string; at1: number | null; at100: number | null; moq: number | null } | null;
}
/** What the distributors said, kept on the item and shown on the To do page. */
export interface Research {
  found: Found[]; notFoundAt: string[]; errors: string[];
  /** "saved": the datasheet was fetched and attached to the part (the item ticks off); "link": only a link; "none". */
  datasheet: "saved" | "link" | "none"; savedFile?: string;
  /** KiCad 10 ships a 3D model for this part (its footprint): a 3D-model item needs no download and is ticked off. */
  kicadModel?: KicadModel | null;
}

const unitAt = (prices: { quantity: number; unitPrice: number }[], q: number) =>
  [...prices].sort((a, b) => a.quantity - b.quantity).filter((p) => p.quantity <= q).pop()?.unitPrice ?? null;

function priceOf(hit: PartRecord): Found["price"] {
  const o = [...hit.offers].filter((x) => x.prices.length).sort((a, b) => (b.stock ?? 0) - (a.stock ?? 0))[0];
  return o ? { sku: o.sku ?? null, stock: o.stock ?? null, currency: o.currency, at1: unitAt(o.prices, 1) ?? o.prices[0]?.unitPrice ?? null,
               at100: unitAt(o.prices, 100), moq: o.moq ?? null } : null;
}

const PDF_LIMIT = 25 * 1048576;

/** A datasheet PDF from its link, or null when the site refuses robots, sends a web page instead, or is too slow. */
async function fetchPdf(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; parts-datasheet-fetch)", accept: "application/pdf,*/*" } });
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    return b.length > 1000 && b.length < PDF_LIMIT && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 ? b : null;
  } catch { return null; }
}

/** The datasheet stored as a project file and attached to the part (the part is made from the distributor's record if new). */
async function saveDatasheet(supabase: SupabaseClient, projectId: string, f: Found, bytes: Uint8Array): Promise<string | null> {
  const name = `${f.mpn.replace(/[^\w.-]+/g, "_")}-datasheet.pdf`;
  if (uploadProblem(name, bytes, POLICIES.reference)) return null;
  const sha = createHash("sha256").update(bytes).digest("hex");
  const path = `${projectId}/references/${sha.slice(0, 16)}-${name}`;
  const { error: upErr } = await supabase.storage.from("project-files").upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (upErr && !/exists|duplicate/i.test(upErr.message)) return null;
  const { data: id, error } = await supabase.rpc("add_project_reference", {
    p_project: projectId, p_kind: "datasheet", p_title: `${f.mpn} datasheet (from ${f.provider})`, p_note: `Fetched from ${f.datasheetUrl}`,
    p_filename: name, p_path: path, p_sha256: sha, p_size: bytes.length, p_mime: "application/pdf",
  });
  if (error || !id) return null;
  const { error: idErr } = await supabase.rpc("record_part_identification", { p_reference: id, p_mpn: f.mpn, p_manufacturer: f.manufacturer || null,
    p_role: f.description || f.mpn, p_subsystem: "other", p_specs: [], p_summary: f.description });
  return idErr ? null : name;
}

/** Asks every configured distributor about one part number. */
async function askDistributors(mpn: string, manufacturer: string | null): Promise<Pick<Research, "found" | "notFoundAt" | "errors">> {
  const found: Found[] = [], notFoundAt: string[] = [], errors: string[] = [];
  await Promise.all(configured().map(async (p) => {
    try {
      let hits: PartRecord[] = await p.searchMpn(mpn, manufacturer);
      let hit = hits.find((r) => matchIdentity({ mpn }, r) !== "different");
      // Ordering codes in brackets ("(LF)(SN)", "(55)") can stop a search: asked again without them, and taken when the
      // distributor's number is the same part with or without those codes.
      const core = mpnCore(mpn);
      if (!hit && core !== mpn.trim().toUpperCase()) {
        hits = await p.searchMpn(core, manufacturer);
        const bare = (x: string) => mpnCore(x).replace(/[^A-Z0-9]/gi, "").toUpperCase();
        hit = hits.find((r) => bare(r.mpn) === bare(mpn)) ?? hits.find((r) => matchIdentity({ mpn: core }, r) !== "different");
      }
      if (!hit) { notFoundAt.push(p.label); return; }
      found.push({ provider: p.label, mpn: hit.mpn, manufacturer: hit.manufacturer, description: hit.description, lifecycle: hit.lifecycle,
                   datasheetUrl: hit.datasheetUrl, productUrl: hit.productUrl ?? hit.offers.find((o) => o.url)?.url ?? null,
                   has3d: !!hit.cad?.has3dModel, cadUrl: hit.cad?.downloadUrl ?? null, package: hit.package, price: priceOf(hit) });
    } catch (e) {
      errors.push(`${p.label}: ${(e as Error).message.slice(0, 160)}`);
    }
  }));
  return { found, notFoundAt, errors };
}

/**
 * Looks up every open To do item that names a part at the distributors (Mouser, DigiKey, Nexar/Octopart): whether the
 * part exists under that number, its datasheet and product pages, and whether a 3D model is published. A datasheet the
 * item asks for is fetched and attached to its part when the maker's site allows it, so the item ticks itself off.
 */
export async function researchFileTasks(supabase: SupabaseClient, projectId: string): Promise<{ items: number; saved: number; kicad: string[]; notFound: string[]; errors: string[] }> {
  if (!configured().length) return { items: 0, saved: 0, kicad: [], notFound: [], errors: ["No distributor is set up on this server."] };
  const { data: rows } = await supabase.from("owner_file_tasks").select("id, kind, mpn, manufacturer").eq("project_id", projectId)
    .eq("status", "open").not("mpn", "is", null).order("created_at").limit(40);
  const items = rows ?? [];
  const byMpn = new Map<string, Research>();
  let saved = 0;
  const notFound: string[] = [], errors: string[] = [];
  const queue = [...new Set(items.map((r) => r.mpn as string))];
  const work = async () => {
    for (let mpn = queue.shift(); mpn; mpn = queue.shift()) {
      const item = items.find((r) => r.mpn === mpn)!;
      const r: Research = { ...(await askDistributors(mpn, item.manufacturer)), datasheet: "none" };
      if (!r.found.length) notFound.push(mpn);
      errors.push(...r.errors);
      const sheet = r.found.find((f) => f.datasheetUrl);
      if (sheet) {
        r.datasheet = "link";
        if (items.some((x) => x.mpn === mpn && x.kind === "datasheet")) {
          for (const f of r.found.filter((x) => x.datasheetUrl)) {
            const pdf = await fetchPdf(f.datasheetUrl!);
            const name = pdf ? await saveDatasheet(supabase, projectId, { ...f, mpn }, pdf) : null;
            if (name) { r.datasheet = "saved"; r.savedFile = name; saved++; break; }
          }
        }
      }
      if (items.some((x) => x.mpn === mpn && x.kind === "3d_model")) {
        const f = r.found.find((x) => x.package || x.description);
        r.kicadModel = await kicadModelFor(mpn, item.manufacturer ?? r.found[0]?.manufacturer ?? null, { package: f?.package, description: f?.description });
      }
      byMpn.set(mpn, r);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const now = new Date().toISOString();
  // A 3D model KiCad already ships is no download for the owner: the item is ticked off.
  const covered = items.filter((it) => it.kind === "3d_model" && byMpn.get(it.mpn as string)?.kicadModel);
  await Promise.all(items.map((it) => supabase.from("owner_file_tasks").update({ research: byMpn.get(it.mpn as string) ?? null, researched_at: now,
      ...(covered.includes(it) ? { status: "done", closed_at: now } : {}) })
    .eq("id", it.id).eq("project_id", projectId)));
  return { items: items.length, saved, kicad: covered.map((it) => it.mpn as string), notFound, errors: [...new Set(errors)].slice(0, 6) };
}
