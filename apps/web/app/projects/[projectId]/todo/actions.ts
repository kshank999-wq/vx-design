"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fail, requireUser } from "@/lib/auth";
import { researchFileTasks } from "@/lib/file-research";
import { refreshFileTasks } from "@/components/FileTasks";
import { askAndPost, questionProblem } from "@/lib/chat";
import { groupRequests, partKey, samePart } from "@vx/planning";
import { matchUnplacedFiles } from "@/lib/part-file-match";

/** Ticks off a to-do, marks it not needed, or opens it again. */
export async function setFileTask(projectId: string, id: string, status: "open" | "done" | "not_needed") {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const { error } = await supabase.from("owner_file_tasks").update({ status, closed_at: status === "open" ? null : new Date().toISOString(), closed_note: null })
    .eq("id", id).eq("project_id", projectId);
  if (error) fail(path, error);
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(`${path}#item-${id}`);
}

/** Done or Not needed on a card that gathers several requests for the same part: all of them close together. */
export async function setFileTasks(projectId: string, ids: string, status: "done" | "not_needed") {
  const path = `/projects/${projectId}/todo`;
  const list = ids.split(",").filter(Boolean);
  const { supabase } = await requireUser();
  const { error } = await supabase.from("owner_file_tasks").update({ status, closed_at: new Date().toISOString() })
    .in("id", list).eq("project_id", projectId);
  if (error) fail(path, error);
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(path);
}

/** "Look up at Mouser, DigiKey and Nexar": every open item's part checked at the distributors, datasheets fetched where allowed. */
export async function researchParts(projectId: string) {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const r = await researchFileTasks(supabase, projectId);
  if (!r.items && r.errors.length) fail(path, r.errors[0]!);
  await refreshFileTasks(supabase, projectId);
  revalidatePath(`/projects/${projectId}`, "layout");
  const msg = [`Looked up ${r.items} item(s) at the distributors.`,
    r.saved ? `${r.saved} datasheet(s) fetched and attached to their parts.` : "",
    r.kicad.length ? `${r.kicad.length} 3D model(s) already come with KiCad, so they were ticked off: ${r.kicad.join(", ")}.` : "",
    r.notFound.length ? `Not found at any distributor (check the part number): ${r.notFound.join(", ")}.` : "",
    r.errors.length ? `Some lookups failed: ${r.errors.join(" | ")}` : ""].filter(Boolean).join(" ");
  redirect(`${path}?notice=${encodeURIComponent(msg)}`);
}

/** "Ask a question" on a to-do: the member's question goes to the design agent with the item it is about, and the answer comes in the chat. */
export async function askAboutItem(projectId: string, id: string, form: FormData) {
  const path = `/projects/${projectId}/todo`;
  const { supabase, userId } = await requireUser();
  const asked = String(form.get("message") ?? "").trim();
  const problem = questionProblem(asked);
  if (problem) fail(path, problem);
  const { data: item } = await supabase.from("owner_file_tasks").select("kind, mpn, manufacturer, title, why").eq("id", id).eq("project_id", projectId).maybeSingle();
  const about = item ? `About the To do item "${item.title}"${item.mpn ? ` (part ${item.mpn}${item.manufacturer ? ` by ${item.manufacturer}` : ""})` : ""}${item.why ? `; why it is needed: ${item.why}` : ""}.\n\n` : "";
  const err = await askAndPost(supabase, userId, projectId, about + asked);
  if (err) fail(path, err);
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(`${path}?notice=${encodeURIComponent("Your question went to the design agent. Its answer is in the chat on the left.")}#item-${id}`);
}

/**
 * "Check for duplicates": a part asked for again by a later step is closed when an earlier request for it was already done,
 * and several open requests for the same part become one (the oldest stays). Each closed item says what it repeats, and
 * can be opened again from the closed list.
 */
export async function checkDuplicates(projectId: string) {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const { data: rows, error } = await supabase.from("owner_file_tasks").select("id, kind, mpn, title, status, closed_at, created_at")
    .eq("project_id", projectId).in("status", ["open", "done"]).order("created_at");
  if (error) fail(path, error);
  const now = new Date().toISOString();
  let repeats = 0, merged = 0;
  // Within one kind: a datasheet already in hand does not answer a request for the part's 3D model.
  const kinds = [...new Set((rows ?? []).map((r) => r.kind))];
  for (const g of kinds.flatMap((k) => groupRequests((rows ?? []).filter((r) => r.kind === k)))) {
    const open = g.filter((r) => r.status === "open");
    if (!open.length) continue;
    const done = g.filter((r) => r.status === "done").sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)))[0];
    const close = done ? open : open.slice(1);
    for (const r of close) {
      const note = done
        ? `Already done${done.closed_at ? ` on ${new Date(done.closed_at).toISOString().slice(0, 10)}` : ""}: ${done.title}`
        : `Same part as: ${open[0]!.title}`;
      const { error: e } = await supabase.from("owner_file_tasks").update({ status: done ? "done" : "not_needed", closed_at: now, closed_note: note })
        .eq("id", r.id).eq("project_id", projectId).eq("status", "open");
      if (e) fail(path, e);
      if (done) repeats++; else merged++;
    }
  }
  revalidatePath(`/projects/${projectId}`, "layout");
  const msg = !repeats && !merged ? "No duplicates found."
    : [repeats ? `${repeats} request(s) repeated a part you had already done, so they were closed.` : "",
       merged ? `${merged} request(s) asked again for a part already on the list, so they were merged into it.` : "",
       "Each one says why under Closed, where you can open it again."].filter(Boolean).join(" ");
  redirect(`${path}?notice=${encodeURIComponent(msg)}`);
}

/** A received file kept in this project only (NDA), or shared in the VX Design parts library. */
export async function setReferenceNda(projectId: string, referenceId: string, nda: boolean) {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("set_reference_nda", { p_id: referenceId, p_nda: nda });
  if (error) fail(path, error);
  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent(nda ? "Kept in this project only (NDA)." : "Shared in the VX Design parts library.")}`);
}

/** "Use it": a file from the VX Design parts library copied into this project and attached to the part it is for. */
export async function useLibraryFile(projectId: string, libraryId: string, mpn: string) {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const { data: rows, error } = await supabase.rpc("library_file", { p_id: libraryId });
  const f = (rows as { storage_path: string; filename: string; mime_type: string | null; kind: string; sha256: string; size_bytes: number }[] | null)?.[0];
  if (error || !f) fail(path, error ?? "That file is no longer in the parts library.");
  const { data: blob, error: de } = await supabase.storage.from("project-files").download(f.storage_path);
  if (de || !blob) fail(path, de ?? "The library file could not be read.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const dest = `${projectId}/references/${f.sha256.slice(0, 16)}-${f.filename.replace(/[^\w.-]+/g, "_").slice(-120)}`;
  const mime = f.mime_type || "application/octet-stream";
  const { error: ue } = await supabase.storage.from("project-files").upload(dest, bytes, { contentType: mime, upsert: false });
  if (ue && !/exists|duplicate/i.test(ue.message)) fail(path, ue);
  const { data: refId, error: ae } = await supabase.rpc("add_project_reference", {
    p_project: projectId, p_kind: f.kind, p_title: f.filename.replace(/\.[^.]+$/, ""), p_note: `From the VX Design parts library (${mpn})`,
    p_filename: f.filename, p_path: dest, p_sha256: f.sha256, p_size: bytes.length, p_mime: mime,
  });
  if (ae && !/already a reference/.test(ae.message)) fail(path, ae);
  if (refId) {
    const { data: parts } = await supabase.from("project_parts").select("id, mpn").eq("project_id", projectId);
    const part = (parts ?? []).find((p) => samePart(partKey(p.mpn), partKey(mpn)));
    if (part) await supabase.rpc("attach_reference_to_part", { p_reference: refId as string, p_part: part.id });
    else await matchUnplacedFiles(supabase, projectId).catch(() => []);
  }
  await refreshFileTasks(supabase, projectId);
  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(`${path}?notice=${encodeURIComponent(`${f.filename} copied from the parts library into this project. Check it, then press Done.`)}`);
}
