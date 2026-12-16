import "server-only";
import type { PlanRequestPayload } from "@vx/planning";
import { loadPlanInputs, loadPreviousPlan } from "@/lib/plan-inputs";
import { addendumSituation } from "@/lib/design-status-load";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * What a plan is made from: every active requirement and project input, plus (when revising) the previous plan and what
 * changed since, or (for an addendum, "Plan the way forward") where the design in use stands. Shared by the plan buttons
 * and the chat. Returns a message instead when there is nothing to plan from.
 */
export async function buildPlanRequest(supabase: Supabase, projectId: string, mode?: "revise" | "fresh" | "addendum") {
  const [{ data: project }, { data: reqs }, { data: caps }, loaded] = await Promise.all([
    supabase.from("projects").select("name, description, supervision_mode").eq("id", projectId).single(),
    supabase.from("requirements").select("ref_code, kind, priority, status, text, notes, acceptance_criteria, created_at, updated_at").eq("project_id", projectId).order("ref_code"),
    supabase.from("tool_capabilities").select("tool_name, operation, status"),
    loadPlanInputs(supabase, projectId),
  ]);
  const active = (reqs ?? []).filter((r) => r.status !== "rejected");
  if (!active.length) return { problem: "Extract or add requirements before generating a plan." } as const;
  const request: PlanRequestPayload = {
    requirements: active.map((r) => ({ refCode: r.ref_code, kind: r.kind, priority: r.priority, status: r.status, text: r.text, notes: r.notes, acceptanceCriteria: r.acceptance_criteria })),
    context: loaded.context, input_ids: loaded.inputIds, inputs: loaded.record, must_address: loaded.mustAddress,
    capabilities: (caps ?? []).map((c) => ({ toolName: c.tool_name, operation: c.operation, status: c.status })),
    supervision_mode: project?.supervision_mode ?? "guided",
  };
  // An addendum continues the plan in use from where the design stands: finished steps kept, every hold-up given a solution.
  const stand = mode === "addendum" ? await addendumSituation(supabase, projectId) : null;
  if (mode === "addendum" && !stand) return { problem: "There is no plan in use yet: approve a plan first; an addendum continues it." } as const;
  const previous = mode === "fresh" ? null : await loadPreviousPlan(supabase, projectId, stand?.planId);
  if (previous) {
    request.revise_from = { version: previous.version, summary: previous.summary, tasks: previous.tasks, deferred: previous.deferred, assumptions: previous.assumptions };
    request.changes = loaded.changes?.items ?? [];
    request.changed_refs = active.filter((r) => r.created_at <= previous.created_at && r.updated_at > previous.created_at).map((r) => r.ref_code);
    if (stand) request.addendum = stand.situation;
  }
  return { problem: null, request, active, stand, previous } as const;
}
