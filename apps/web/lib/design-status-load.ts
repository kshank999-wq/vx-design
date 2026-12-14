/**
 * Loads what the design status report needs (the plan in use, its steps, hold-ups, workers, stages) and works it out.
 * Shared by the status page and the plan addendum, which plans the way forward from exactly what the report shows.
 */
import type { AddendumSituation } from "@vx/planning";
import type { createClient } from "./supabase/server";
import { designStatus, type DesignStatus, type StatusTask } from "./design-status";
import { statusWords, type StatusWords } from "./status-words";

type Supa = Awaited<ReturnType<typeof createClient>>;

export interface LoadedStatus {
  project: { name: string; stage_gates: boolean | null } | null;
  plan: { id: string; version: number; label: string | null } | null;
  tasks: StatusTask[];
  run: { status: string; stop_reason: string | null } | null;
  S: DesignStatus;
}

export async function loadDesignStatus(supabase: Supa, projectId: string, T: StatusWords): Promise<LoadedStatus> {
  const [{ data: project }, { data: plan }] = await Promise.all([
    supabase.from("projects").select("name, stage_gates").eq("id", projectId).maybeSingle(),
    supabase.from("plans").select("id, version, label").eq("project_id", projectId).eq("status", "approved").maybeSingle(),
  ]);
  const planId = plan?.id ?? "00000000-0000-0000-0000-000000000000";
  const [{ data: tasks }, { data: files }, { data: questions }, { data: run }, { data: workers }, { data: stages }] = await Promise.all([
    supabase.from("tasks").select("id, key, title, discipline, board, status, position, stage, risk_level, blocker_reason, deferred_at, skipped_at, redo_pending")
      .eq("plan_id", planId),
    supabase.from("owner_file_tasks").select("id, title, task_id").eq("project_id", projectId).eq("status", "open").order("created_at"),
    supabase.from("project_questions").select("id, question").eq("project_id", projectId).eq("status", "open").order("created_at"),
    supabase.from("runs").select("status, stop_reason, allowed_risk_levels, authorized_task_ids").eq("plan_id", planId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("workers").select("disciplines, last_seen_at").gte("last_seen_at", new Date(Date.now() - 60_000).toISOString()),
    supabase.rpc("stage_status", { p_project: projectId }),
  ]);
  const ids = (tasks ?? []).map((t) => t.id);
  const [{ data: deps }, { data: approvals }] = ids.length ? await Promise.all([
    supabase.from("task_dependencies").select("task_id, depends_on_task_id").in("task_id", ids),
    supabase.from("approvals").select("task_id, reason, built_ahead").in("task_id", ids).eq("status", "pending"),
  ]) : [{ data: [] }, { data: [] }];
  const stageRows = (stages ?? []) as { stage: string; unlocked: boolean; blockers: { text: string }[] }[];

  const S = designStatus({
    hasPlan: !!plan,
    tasks: (tasks ?? []) as StatusTask[],
    deps: deps ?? [],
    approvals: approvals ?? [],
    files: files ?? [],
    questions: questions ?? [],
    run: run ?? null,
    online: new Set((workers ?? []).flatMap((w) => (w.disciplines ?? []) as string[])),
    gates: { enabled: !!project?.stage_gates, unlocked: new Set(stageRows.filter((r) => r.unlocked).map((r) => r.stage)),
             blockers: new Map(stageRows.map((r) => [r.stage, (r.blockers ?? []).map((b) => b.text)])) },
  }, T);
  return { project: project ?? null, plan: plan ?? null, tasks: (tasks ?? []) as StatusTask[], run: run ?? null, S };
}

/** The version an addendum continues: 12 for v12, v12B and v12C. */
export const addendumBase = (p: { version: number; label: string | null }) => Number(/^(\d+)[A-Z]$/.exec(p.label ?? "")?.[1] ?? p.version);

const STATE: Record<string, string> = {
  complete: "done", awaiting_approval: "waiting for the owner's OK", running: "being worked on", ready: "not started",
  failed: "couldn't finish", blocked: "waiting for something", draft: "not started", canceled: "canceled",
};

/** Where the design stands, in the planner's words (always English: it is read by the model, not shown). */
export async function addendumSituation(supabase: Supa, projectId: string): Promise<{ situation: AddendumSituation; planId: string } | null> {
  const L = await loadDesignStatus(supabase, projectId, statusWords("en"));
  if (!L.plan) return null;
  const ordered = [...L.tasks].sort((a, b) => a.position - b.position);
  const state = (t: StatusTask) => t.skipped_at ? "skipped by the owner" : t.deferred_at ? "on hold" : t.redo_pending ? "starting again (an earlier step was sent back)" : STATE[t.status] ?? t.status;
  return {
    planId: L.plan.id,
    situation: {
      of_version: addendumBase(L.plan),
      done_keys: ordered.filter((t) => t.status === "complete").map((t) => t.key),
      task_states: ordered.map((t) => `${t.key}: ${state(t)}${t.blocker_reason && ["failed", "blocked"].includes(t.status) ? ` — ${t.blocker_reason}` : ""}`),
      holdups: L.S.holdups.map((h) => `${h.title}${h.detail ? ` — ${h.detail}` : ""}. Holds up: ${h.holds.join(", ") || "no step"}. Clears now when: ${h.clear}`),
      notes: [
        `${L.S.done} of ${L.S.total} steps done; ${L.S.awaiting} waiting for the owner's OK; ${L.S.canContinue} can continue now; ${L.S.waiting} waiting on other parts.`,
        ...(L.run ? [`The latest run is ${L.run.status}${L.run.stop_reason ? `: ${L.run.stop_reason}` : ""}.`] : ["No run has been started on this plan."]),
      ],
    },
  };
}
