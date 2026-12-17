"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { extractRequirements, generatePlan, planPayload, PlanValidationError, revisePlan } from "@vx/planning";
import { fail, requireUser } from "@/lib/auth";
import { getModel, getReadingModel } from "@/lib/model";
import { formFile } from "@/lib/staged";
import { markExtractionFailed, persistExtraction, prepareExtraction, reusableRequirements, storeDocument } from "@/lib/documents";
import { buildPlanRequest, upToDateDraft } from "@/lib/plan-request";

export async function uploadDocument(projectId: string, form: FormData) {
  const base = `/projects/${projectId}`, path = `${base}?tab=documents`;
  const { supabase, userId } = await requireUser();
  let file: File | null = null;
  try { file = await formFile(supabase, form, "file"); } catch (e) { fail(path, (e as Error).message); }
  if (!file) fail(path, "Choose a DOCX, PDF, Markdown or text file.");
  let stored;
  try { stored = await storeDocument(supabase, userId, projectId, file); } catch (e) { fail(path, (e as Error).message); }
  revalidatePath(base);
  redirect(`${path}&notice=${encodeURIComponent(`Uploaded ${file.name}: ${stored.sections} sections.`)}`);
}

export async function runExtraction(projectId: string, documentId: string, from?: string) {
  const path = from === "inputs" ? `/projects/${projectId}/inputs?step=1` : `/projects/${projectId}?tab=documents`;
  const { supabase } = await requireUser();
  let choice;
  try { choice = await getReadingModel(supabase, projectId); } catch (e) { fail(path, e); }
  let prepared;
  try { prepared = await prepareExtraction(supabase, documentId); } catch (e) { fail(path, (e as Error).message); }
  try {
    const result = await extractRequirements(prepared.parsed, choice.model, { reuse: await reusableRequirements(supabase, projectId, [prepared.id]) });
    await persistExtraction(supabase, projectId, prepared, result, choice);
  } catch (e) {
    await markExtractionFailed(supabase, documentId, (e as Error).message, choice.label);
    fail(path, `Extraction failed: ${(e as Error).message}`);
  }
  revalidatePath(path.split("?")[0]!);
  redirect(path);
}

export async function setRequirementStatus(projectId: string, requirementId: string, status: string) {
  const base = `/projects/${projectId}`, path = `${base}?tab=requirements`;
  const { supabase } = await requireUser();
  if (!["confirmed", "rejected", "extracted", "ambiguous"].includes(status)) fail(path, "Invalid status.");
  const { error } = await supabase.from("requirements").update({ status }).eq("id", requirementId);
  if (error) fail(path, error);
  revalidatePath(base);
}

/** Confirms or rejects every extracted (or ambiguous) requirement at once, optionally one document's. */
export async function bulkReviewRequirements(projectId: string, from: "extracted" | "ambiguous", to: "confirmed" | "rejected", form: FormData) {
  const base = `/projects/${projectId}`, path = `${base}?tab=requirements`;
  const { supabase } = await requireUser();
  const doc = String(form.get("doc") ?? "") || null;
  const { data, error } = await supabase.rpc("bulk_review_requirements", { p_project: projectId, p_from: from, p_to: to, p_document: doc });
  if (error) fail(path, error);
  revalidatePath(base);
  redirect(`${path}&notice=${encodeURIComponent(`${data} ${from} requirement(s) ${to}.`)}`);
}

/** Above this many active requirements the plan is made by a worker: the web server's request limit is 5 minutes. */
const WEB_PLAN_LIMIT = Number(process.env.VX_WEB_PLAN_MAX_REQUIREMENTS ?? 80);

/**
 * A plan from every project input: requirements (with acceptance criteria), intake, freeze, standards, references, prior
 * work, chosen parts. When a plan exists, the latest one is revised with what changed since it was made (much less work
 * than planning again); `mode: "fresh"` plans from scratch.
 */
export async function createPlan(projectId: string, from?: string, mode?: "revise" | "fresh" | "addendum" | FormData) {
  const path = from === "inputs" ? `/projects/${projectId}/inputs?step=5` : from === "plan" ? `/projects/${projectId}/plan?from=plan` : `/projects/${projectId}?tab=plans`;
  const { supabase } = await requireUser();
  const built = await buildPlanRequest(supabase, projectId, mode instanceof FormData ? undefined : mode);
  if (built.problem) fail(path, built.problem);
  const { request, active, stand, previous } = built;
  const addendumName = stand && previous ? `v${previous.version}` : "";
  // Pressed again with nothing new: the draft already written has it all, so approve that one.
  const current = stand ? await upToDateDraft(supabase, projectId, request) : null;
  if (current) redirect(`/projects/${projectId}/plans/${current.id}?notice=${encodeURIComponent(`Everything is current: plan v${current.version} already has every change and answer since plan ${addendumName}. Nothing new to revise; approve plan v${current.version} to carry on.`)}`);

  // Large projects: a worker plans (it has no time limit); this page and the inputs page show progress.
  if (active.length > WEB_PLAN_LIMIT) {
    const { error } = await supabase.rpc("request_plan", { p_project: projectId, p_payload: request });
    if (error) fail(path, error);
    revalidatePath(path.split("?")[0]!);
    redirect(`${path}&notice=${encodeURIComponent(stand
      ? `Revising and updating plan ${addendumName}: a worker is working out what is left and how each hold-up is solved. This page updates by itself and links to the addendum when it is ready (usually a few minutes).`
      : previous
      ? `Updating plan v${previous.version} with what changed: a worker is revising it. This page updates by itself and links to the new version when it is ready (usually a few minutes).`
      : `Planning ${active.length} requirements: a worker is generating the plan. This page updates by itself and links to the plan when it is ready (usually 5 to 15 minutes).`)}`);
  }

  let choice;
  try { choice = getModel(projectId); } catch (e) { fail(path, e); }
  let planId: string;
  try {
    const opts = { capabilities: request.capabilities, projectContext: request.context, inputIds: request.input_ids, mustAddress: request.must_address };
    const plan = request.revise_from
      ? await revisePlan(request.revise_from, request.requirements, choice.model, { ...opts, changes: request.changes ?? [], changedRefs: request.changed_refs ?? [],
                                                                                      addendum: request.addendum ?? undefined })
      : await generatePlan(request.requirements, choice.model, opts);
    const payload = planPayload(plan, { model: choice.label, offline: choice.offline, supervisionMode: request.supervision_mode, inputs: request.inputs });
    const { data, error } = await supabase.rpc("create_plan_version", { p_project_id: projectId, p_payload: payload });
    if (error) throw new Error(error.message);
    planId = data as string;
  } catch (e) {
    const message = e instanceof PlanValidationError
      ? `The generated plan failed validation after ${e.attempts} attempts: ${e.problems.map((p) => p.message).join("; ")}`
      : `Plan generation failed: ${(e as Error).message}`;
    fail(path, message);
  }
  if (stand && from === "plan") {
    // The way forward is read on the plan page itself: what is left, each problem with its solution, then approve.
    const { data: made } = await supabase.from("plans").select("version, label").eq("id", planId).maybeSingle();
    redirect(`/projects/${projectId}/plan?notice=${encodeURIComponent(`Plan v${made?.version} is the revised and updated plan ${addendumName}: read what is left and how each problem is solved, then approve it to carry on. Finished steps are kept.`)}`);
  }
  redirect(`/projects/${projectId}/plans/${planId}`);
}

const INVITE_ROLES = ["client", "reviewer", "engineer", "viewer"];

export async function inviteMember(projectId: string, form: FormData) {
  const base = `/projects/${projectId}`, path = `${base}?tab=team`;
  const { supabase } = await requireUser();
  const email = String(form.get("email") ?? "").trim();
  const role = String(form.get("role") ?? "client");
  if (!INVITE_ROLES.includes(role)) fail(path, "Unknown role.");
  const { data, error } = await supabase.rpc("invite_member", { p_project_id: projectId, p_email: email, p_role: role });
  if (error) fail(path, error);
  revalidatePath(base);
  const notice = data === "added" ? `${email} already has an account and was added as ${role}.`
    : `Invitation recorded: when ${email} signs up with that address, they join as ${role}. Send them the sign-up link yourself; VX Design does not email yet.`;
  redirect(`${path}&notice=${encodeURIComponent(notice)}`);
}
