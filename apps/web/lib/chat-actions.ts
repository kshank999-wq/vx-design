import "server-only";
import { z } from "zod";
import { buildPlanRequest, upToDateDraft } from "@/lib/plan-request";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * What the chat can do in the workflow when the member asks for it: pause, resume, stop everything, start again, cancel
 * the plan being written, revise and update the plan, update the plan with what changed, try a step again, put a step on hold,
 * or give a step guidance. Each runs with the member's own permissions (the database refuses what their role may not do),
 * exactly as the buttons on the pages do. Approvals stay with the Approve / Send back buttons.
 */
export const CHAT_ACTIONS = ["pause_work", "resume_work", "stop_everything", "start_again", "cancel_plan", "plan_way_forward",
  "update_plan", "retry_step", "hold_step", "step_guidance", "change_requirement", "drop_requirement", "add_part", "approve_plan"] as const;

const REQ_KINDS = ["functional", "electrical", "power", "mechanical", "thermal", "interface", "environmental", "regulatory", "manufacturing", "cost", "other"] as const;

export const ChatAction = z.object({
  kind: z.enum(CHAT_ACTIONS),
  task_key: z.string().nullable().describe("For retry_step, hold_step and step_guidance: the step's key from TASKS; else null."),
  note: z.string().nullable().describe("For hold_step and step_guidance: the reason or the guidance, in the member's words. For change_requirement, drop_requirement and add_part: why (the member's decision, briefly). Else null."),
  ref_code: z.string().nullable().describe("For change_requirement (to rewrite an existing one) and drop_requirement: its ref code from REQUIREMENTS; null for change_requirement to add a new requirement. Else null."),
  requirement_kind: z.enum(REQ_KINDS).nullable().describe("For change_requirement: the requirement's kind. Else null."),
  text: z.string().nullable().describe("For change_requirement: the requirement's full new wording (one 'shall' statement). Else null."),
  mpn: z.string().nullable().describe("For add_part: the orderable part number (or the standard's name, e.g. 'NP-F570', for a standard part). Else null."),
  manufacturer: z.string().nullable().describe("For add_part: the maker, if known. Else null."),
  role: z.string().nullable().describe("For add_part: what the part does in this product and how many (e.g. '2x battery pack, one in each bottom corner'). Else null."),
});
export type ChatAction = z.infer<typeof ChatAction>;

export interface ActionResult { kind: ChatAction["kind"]; ok: boolean; text: string }

const ACTIVE = ["pending", "running", "paused"];

async function approvedPlan(supabase: Supabase, projectId: string) {
  const { data } = await supabase.from("plans").select("id, version, label").eq("project_id", projectId).eq("status", "approved").maybeSingle();
  return data as { id: string; version: number; label: string | null } | null;
}

/** A run that is not going continues where it stopped; a canceled or failed one starts again as a new run with the same limits. */
async function startAgain(supabase: Supabase, projectId: string): Promise<ActionResult> {
  const kind = "start_again" as const;
  const plan = await approvedPlan(supabase, projectId);
  if (!plan) return { kind, ok: false, text: "There is no approved plan to run yet." };
  const { data: runs } = await supabase.from("runs").select("*").eq("plan_id", plan.id).order("created_at", { ascending: false }).limit(5);
  if ((runs ?? []).some((r) => ACTIVE.includes(r.status))) return { kind, ok: false, text: "The work of the plan in use is already going." };
  const last = runs?.[0];
  if (!last) return { kind, ok: false, text: "This plan has never run: authorize its first run on the plan page (that is where its spending limits are set)." };
  if (last.status === "stopped") {
    const { error } = await supabase.rpc("restart_run", { p_run: last.id });
    return error ? { kind, ok: false, text: `Could not restart the run: ${error.message}` } : { kind, ok: true, text: "Restarted the run where it stopped." };
  }
  const base = String(last.name ?? "Run").replace(/ \(continued( \d+)?\)$/, "");
  const { error } = await supabase.rpc("authorize_run", {
    p_plan_id: last.plan_id, p_mode: last.mode, p_max_ai_spend_usd: last.max_ai_spend_usd, p_max_compute_spend_usd: last.max_compute_spend_usd,
    p_allowed_risk_levels: last.allowed_risk_levels, p_max_retries_per_task: last.max_retries_per_task, p_task_ids: last.authorized_task_ids,
    p_stop_conditions: last.stop_conditions, p_name: /^Run$/.test(base) ? undefined : base,
  });
  return error ? { kind, ok: false, text: `Could not start a new run: ${error.message}` } : { kind, ok: true, text: "Started a new run of the plan with the same limits (finished work is kept)." };
}

/** After a step is queued again, keep the work going: the run going picks it up, or the last run continues. */
async function keepGoing(supabase: Supabase, planId: string): Promise<string> {
  const { data: runs } = await supabase.from("runs").select("id, status, stop_conditions").eq("plan_id", planId).order("created_at", { ascending: false }).limit(1);
  const run = runs?.[0];
  if (!run) return "";
  if (ACTIVE.includes(run.status)) return " The run that is going picks it up next.";
  const { error } = await supabase.rpc("continue_run", { p_run: run.id, p_ai: 0, p_auto_approve: !!(run.stop_conditions as { auto_approve?: boolean } | null)?.auto_approve,
    p_retry_failed: false, p_include_critical: false, p_compute: null });
  return error ? ` The run could not continue: ${error.message}` : " The run is going again.";
}

async function stepOf(supabase: Supabase, projectId: string, key: string | null) {
  const plan = await approvedPlan(supabase, projectId);
  if (!plan || !key) return { plan, task: null };
  const { data } = await supabase.from("tasks").select("id, key, title").eq("plan_id", plan.id).eq("key", key).maybeSingle();
  return { plan, task: data as { id: string; key: string; title: string } | null };
}

async function requestPlan(supabase: Supabase, projectId: string, mode: "addendum" | "revise"): Promise<ActionResult> {
  const kind = mode === "addendum" ? "plan_way_forward" as const : "update_plan" as const;
  const built = await buildPlanRequest(supabase, projectId, mode);
  if (built.problem) return { kind, ok: false, text: built.problem };
  const current = mode === "addendum" ? await upToDateDraft(supabase, projectId, built.request) : null;
  if (current) return { kind, ok: true, text: `Everything is current: plan v${current.version} already has every change and answer. Nothing new to revise; approve plan v${current.version} on the plan page to carry on.` };
  // From the chat the plan is always written by a worker: the page shows its progress and links to it when ready.
  const { error } = await supabase.rpc("request_plan", { p_project: projectId, p_payload: built.request });
  if (error) return { kind, ok: false, text: `Could not ask for the plan: ${error.message}` };
  return { kind, ok: true, text: mode === "addendum"
    ? `Asked a worker to revise and update plan v${built.previous?.version ?? ""}; the plan page shows its progress and links to it when it is ready.`
    : `Asked a worker to update plan v${built.previous?.version ?? ""} with what changed; the plan page links to the new version when it is ready.` };
}

const PREFIX: Record<string, string> = { functional: "FUN", electrical: "ELE", power: "PWR", mechanical: "MEC", thermal: "THE", interface: "IFC",
  environmental: "ENV", regulatory: "REG", manufacturing: "MFG", cost: "CST", other: "GEN" };
const stamp = () => new Date().toISOString().slice(0, 10);

/** Rewrites a requirement (the old wording is kept in its notes) or adds a new one, confirmed: the member decided it. */
async function changeRequirement(supabase: Supabase, projectId: string, a: ChatAction): Promise<ActionResult> {
  const kind = "change_requirement" as const;
  const text = (a.text ?? "").trim();
  if (text.length < 5) return { kind, ok: false, text: "No requirement wording was given." };
  const why = a.note?.trim() ? ` Why: ${a.note.trim().slice(0, 500)}` : "";
  if (a.ref_code) {
    const { data: r } = await supabase.from("requirements").select("id, text, notes").eq("project_id", projectId).eq("ref_code", a.ref_code).maybeSingle();
    if (!r) return { kind, ok: false, text: `There is no requirement ${a.ref_code}.` };
    const notes = `${r.notes ? `${r.notes}\n` : ""}Changed in the chat on ${stamp()} (was: "${r.text.slice(0, 600)}").${why}`.slice(-4000);
    const { error } = await supabase.from("requirements").update({ text, status: "confirmed", notes, ...(a.requirement_kind ? { kind: a.requirement_kind } : {}) }).eq("id", r.id);
    return error ? { kind, ok: false, text: `Could not change ${a.ref_code}: ${error.message}` } : { kind, ok: true, text: `Changed ${a.ref_code}: "${text}"` };
  }
  const k = a.requirement_kind ?? "other";
  const prefix = `REQ-${PREFIX[k] ?? "GEN"}-`;
  const { data: same } = await supabase.from("requirements").select("ref_code").eq("project_id", projectId).like("ref_code", `${prefix}%`);
  const next = Math.max(0, ...(same ?? []).map((x) => Number(x.ref_code.slice(prefix.length)) || 0)) + 1;
  const ref = `${prefix}${String(next).padStart(3, "0")}`;
  const { error } = await supabase.from("requirements").insert({ project_id: projectId, ref_code: ref, kind: k, status: "confirmed", priority: "must", text,
    origin: "chat", notes: `Added in the chat on ${stamp()}.${why}` });
  return error ? { kind, ok: false, text: `Could not add the requirement: ${error.message}` } : { kind, ok: true, text: `Added ${ref}: "${text}"` };
}

async function dropRequirement(supabase: Supabase, projectId: string, a: ChatAction): Promise<ActionResult> {
  const kind = "drop_requirement" as const;
  const { data: r } = await supabase.from("requirements").select("id, text, notes").eq("project_id", projectId).eq("ref_code", a.ref_code ?? "").maybeSingle();
  if (!r) return { kind, ok: false, text: `There is no requirement ${a.ref_code ?? ""}.` };
  const notes = `${r.notes ? `${r.notes}\n` : ""}Dropped in the chat on ${stamp()}.${a.note?.trim() ? ` Why: ${a.note.trim().slice(0, 500)}` : ""}`.slice(-4000);
  const { error } = await supabase.from("requirements").update({ status: "rejected", notes }).eq("id", r.id);
  return error ? { kind, ok: false, text: `Could not drop ${a.ref_code}: ${error.message}` } : { kind, ok: true, text: `Dropped ${a.ref_code} ("${r.text.slice(0, 160)}").` };
}

/** Records a chosen part (or updates it when already listed). */
async function addPart(supabase: Supabase, projectId: string, a: ChatAction): Promise<ActionResult> {
  const kind = "add_part" as const;
  const mpn = (a.mpn ?? "").trim(), role = (a.role ?? "").trim() || "Chosen in the chat";
  if (!mpn) return { kind, ok: false, text: "No part number was given." };
  const bare = (x: string) => x.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const { data: have } = await supabase.from("project_parts").select("id, mpn").eq("project_id", projectId);
  const existing = (have ?? []).find((p) => bare(p.mpn) === bare(mpn));
  const note = `Chosen in the chat on ${stamp()}.${a.note?.trim() ? ` ${a.note.trim()}` : ""}`.slice(0, 4000);
  const { error } = await supabase.rpc("save_project_part", { p_project: projectId, p_id: existing?.id ?? null, p_mpn: mpn, p_manufacturer: a.manufacturer?.trim() || null,
    p_role: role.slice(0, 300), p_subsystem: /batter|power|charg|regulat/i.test(role) ? "power" : "other", p_status: "selected", p_note: note });
  return error ? { kind, ok: false, text: `Could not record ${mpn}: ${error.message}` }
    : { kind, ok: true, text: `${existing ? "Updated" : "Added"} ${mpn}${a.manufacturer ? ` (${a.manufacturer})` : ""} in the parts list: ${role}.` };
}

/** Approves the newest plan waiting for approval, as the owner's Approve button does (the run is started separately). */
async function approvePlan(supabase: Supabase, projectId: string): Promise<ActionResult> {
  const kind = "approve_plan" as const;
  const { data: plans } = await supabase.from("plans").select("id, version, status").eq("project_id", projectId).in("status", ["draft", "awaiting_approval"])
    .order("version", { ascending: false }).limit(1);
  const plan = plans?.[0];
  if (!plan) return { kind, ok: false, text: "No plan is waiting for approval (a revised plan may still be being written)." };
  if (plan.status === "draft") {
    const { error } = await supabase.rpc("submit_plan", { p_plan_id: plan.id });
    if (error) return { kind, ok: false, text: `Could not submit plan v${plan.version}: ${error.message}` };
  }
  const { data: active } = await supabase.from("runs").select("id, plan_id").eq("project_id", projectId).in("status", ["pending", "running", "paused"]);
  for (const r of active ?? []) if (r.plan_id !== plan.id) await supabase.rpc("control_run", { p_run_id: r.id, p_action: "cancel" });
  const { error } = await supabase.rpc("decide_plan", { p_plan_id: plan.id, p_approve: true, p_note: "Approved by the project owner in the chat." });
  if (error) return { kind, ok: false, text: /running tasks/.test(error.message) ? "The current run is still finishing a step; ask me again in a minute." : `Could not approve plan v${plan.version}: ${error.message}` };
  const { data: stored } = await supabase.from("plan_impact_reviews").select("review").eq("plan_id", plan.id).maybeSingle();
  const keep = ((stored?.review as { steps?: { key: string; redo: boolean }[] } | null)?.steps ?? []).filter((x) => !x.redo).map((x) => x.key);
  if (keep.length) await supabase.rpc("keep_finished_work", { p_plan: plan.id, p_keys: keep, p_reason: "The design agent found the plan change does not affect this step." });
  return { kind, ok: true, text: `Approved plan v${plan.version}: it is the plan in use now.${keep.length ? ` ${keep.length} finished step(s) it does not affect are kept.` : ""} Say "start it again" to run it.` };
}

async function runOne(supabase: Supabase, projectId: string, a: ChatAction): Promise<ActionResult> {
  const kind = a.kind;
  switch (kind) {
    case "change_requirement": return changeRequirement(supabase, projectId, a);
    case "drop_requirement": return dropRequirement(supabase, projectId, a);
    case "add_part": return addPart(supabase, projectId, a);
    case "approve_plan": return approvePlan(supabase, projectId);
    case "pause_work": case "resume_work": {
      const from = kind === "pause_work" ? ["running", "pending"] : ["paused"];
      const { data: runs } = await supabase.from("runs").select("id").eq("project_id", projectId).in("status", from);
      if (!runs?.length) return { kind, ok: false, text: kind === "pause_work" ? "Nothing is running to pause." : "Nothing is paused." };
      const errs: string[] = [];
      for (const r of runs) { const { error } = await supabase.rpc("control_run", { p_run_id: r.id, p_action: kind === "pause_work" ? "pause" : "resume" }); if (error) errs.push(error.message); }
      if (errs.length === runs.length) return { kind, ok: false, text: `Could not ${kind === "pause_work" ? "pause" : "resume"}: ${errs[0]}` };
      return { kind, ok: true, text: kind === "pause_work" ? `Paused ${runs.length - errs.length} run(s): steps already running finish, then work stops.` : `Resumed ${runs.length - errs.length} run(s).` };
    }
    case "stop_everything": {
      const { data, error } = await supabase.rpc("stop_project_work", { p_project: projectId });
      if (error) return { kind, ok: false, text: `Could not stop: ${error.message}` };
      const n = data as { plan_requests: number; runs: number };
      return { kind, ok: true, text: n.plan_requests || n.runs ? `Stopped everything: ${n.runs} run(s) and ${n.plan_requests} plan being written. Finished work is kept.` : "Nothing was running." };
    }
    case "start_again": return startAgain(supabase, projectId);
    case "cancel_plan": {
      const { data: reqs } = await supabase.from("plan_requests").select("id").eq("project_id", projectId).in("status", ["queued", "running"]);
      if (!reqs?.length) return { kind, ok: false, text: "No plan is being written." };
      for (const r of reqs) { const { error } = await supabase.rpc("cancel_plan_request", { p_id: r.id }); if (error) return { kind, ok: false, text: `Could not cancel: ${error.message}` }; }
      return { kind, ok: true, text: "Canceled the plan being written; it can be asked for again." };
    }
    case "plan_way_forward": return requestPlan(supabase, projectId, "addendum");
    case "update_plan": return requestPlan(supabase, projectId, "revise");
    case "retry_step": case "hold_step": case "step_guidance": {
      const { plan, task } = await stepOf(supabase, projectId, a.task_key);
      if (!plan) return { kind, ok: false, text: "There is no approved plan." };
      if (!task) return { kind, ok: false, text: `There is no step "${a.task_key ?? ""}" in the plan in use.` };
      if (kind === "step_guidance") {
        const { error } = await supabase.rpc("add_task_guidance", { p_task: task.id, p_note: (a.note ?? "").slice(0, 4000) });
        return error ? { kind, ok: false, text: `Could not save the guidance: ${error.message}` } : { kind, ok: true, text: `Saved the guidance for "${task.title}"; its next attempt follows it.` };
      }
      if (kind === "hold_step") {
        const { error } = await supabase.rpc("skip_step", { p_task: task.id, p_note: (a.note ?? "Put on hold from the chat").slice(0, 2000) });
        return error ? { kind, ok: false, text: `Could not put it on hold: ${error.message}` } : { kind, ok: true, text: `Put "${task.title}" on hold: the steps after it carry on without it.${await keepGoing(supabase, plan.id)}` };
      }
      const { error } = await supabase.rpc("retry_step", { p_task: task.id });
      return error ? { kind, ok: false, text: `Could not try it again: ${error.message}` } : { kind, ok: true, text: `Queued "${task.title}" to be tried again.${await keepGoing(supabase, plan.id)}` };
    }
  }
}

/** Runs what the member asked for, in order; one failing does not stop the others. */
export async function runChatActions(supabase: Supabase, projectId: string, actions: ChatAction[]): Promise<ActionResult[]> {
  const out: ActionResult[] = [];
  // Record the decisions first, then the plan actions that build on them.
  const order = (k: ChatAction["kind"]) => ["change_requirement", "drop_requirement", "add_part"].includes(k) ? 0 : k === "approve_plan" ? 2 : 1;
  for (const a of [...actions].sort((x, y) => order(x.kind) - order(y.kind)).slice(0, 20)) {
    try { out.push(await runOne(supabase, projectId, a)); }
    catch (e) { out.push({ kind: a.kind, ok: false, text: `Could not do it: ${(e as Error).message.slice(0, 200)}` }); }
  }
  return out;
}

/** The literal commands the offline stand-in understands, so the chat can still act without a model. */
export function offlineActions(question: string): ChatAction[] {
  const q = question.toLowerCase();
  const none = { task_key: null, note: null, ref_code: null, requirement_kind: null, text: null, mpn: null, manufacturer: null, role: null };
  const one = (kind: ChatAction["kind"]): ChatAction[] => [{ ...none, kind }];
  if (/\bstop everything\b/.test(q)) return one("stop_everything");
  if (/\bcancel (the )?plan\b/.test(q)) return one("cancel_plan");
  if (/\b(plan the way forward|revise and update (the )?plan)\b/.test(q)) return one("plan_way_forward");
  if (/^\s*(please\s+)?pause\b/.test(q)) return one("pause_work");
  if (/^\s*(please\s+)?(resume|carry on)\b/.test(q)) return one("resume_work");
  if (/\b(start (it )?again|restart)\b/.test(q)) return one("start_again");
  const retry = /\b(?:retry|try again)\s+(?:step\s+)?([a-z0-9][a-z0-9-]*)\b/.exec(q);
  if (retry && retry[1] !== "the") return [{ ...none, kind: "retry_step", task_key: retry[1]! }];
  return [];
}
