"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fail, requireUser } from "@/lib/auth";
import { researchFileTasks } from "@/lib/file-research";
import { refreshFileTasks } from "@/components/FileTasks";
import { askAndPost, questionProblem } from "@/lib/chat";

/** Ticks off a to-do, marks it not needed, or opens it again. */
export async function setFileTask(projectId: string, id: string, status: "open" | "done" | "not_needed") {
  const path = `/projects/${projectId}/todo`;
  const { supabase } = await requireUser();
  const { error } = await supabase.from("owner_file_tasks").update({ status, closed_at: status === "open" ? null : new Date().toISOString() })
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
