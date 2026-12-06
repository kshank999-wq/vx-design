/**
 * In-app completion report for a run (spec §7, §10): what finished, links to outputs,
 * failed checks, open approvals, recoveries, spend, and recommended next tasks.
 */
import type { RunRow, WorkerDb } from "./db.ts";

export interface RunReport {
  version: 1;
  generated_at: string;
  headline: string;
  final_status: "completed" | "stopped" | "failed" | "canceled";
  stop_reason: string | null;
  tasks: { id: string; key: string; title: string; discipline: string; status: string; attempts: number;
           blocker_reason: string | null; executions: number; interruptions: number }[];
  outputs: { task_key: string; artifact: string; version: number; status: "committed" | "awaiting_approval";
             version_id: string; storage_path: string; summary: string | null }[];
  checks: { task_key: string; kind: string; result: string; evidence_category: string; summary: string }[];
  open_approvals: { task_key: string; reason: string }[];
  recoveries: { task_key: string; execution_id: string; note: string }[];
  costs: { ai_usd: number; compute_usd: number; max_ai_usd: number; max_compute_usd: number };
  next_steps: string[];
}

const STAGE_NAMES: Record<string, string> = {
  S0: "intake and feasibility", S1: "concept and industrial design", S2: "system architecture", S3: "detailed design",
  S4: "sourcing and DFM", S5: "prototype packages and RFQs", S6: "build and validation", S7: "compliance and production", S8: "lifecycle",
};

export async function buildRunReport(db: WorkerDb, run: RunRow, waitingFor: string[] = []): Promise<RunReport> {
  const c = db.client;
  const [{ data: tasks }, { data: execs }, { data: costs }] = await Promise.all([
    c.from("tasks").select("id, key, title, discipline, stage, status, attempts, blocker_reason, risk_level, position")
      .eq("plan_id", run.plan_id).order("position"),
    c.from("executions").select("id, task_id, status, error, resumed_from_id").eq("run_id", run.id).order("created_at"),
    c.from("cost_events").select("kind, cost_usd").eq("run_id", run.id),
  ]);
  const execIds = (execs ?? []).map((e) => e.id);
  // Stage gates: ready tasks in a stage that is not unlocked wait for a sign-off.
  const { data: project } = await c.from("projects").select("stage_gates").eq("id", run.project_id).single();
  const stages = project?.stage_gates
    ? ((await c.rpc("stage_status", { p_project: run.project_id })).data as { stage: string; current: boolean; unlocked: boolean }[] | null) ?? []
    : [];
  const locked = new Set(stages.filter((s) => !s.unlocked).map((s) => s.stage));
  const currentStage = stages.find((s) => s.current)?.stage;
  const [{ data: versions }, { data: checks }, { data: approvals }, { data: deps }] = await Promise.all([
    execIds.length
      ? c.from("artifact_versions").select("id, version, status, validated_at, storage_path, summary, produced_by_task_id, artifacts(name)")
          .in("produced_by_execution_id", execIds)
      : Promise.resolve({ data: [] as never[] }),
    execIds.length
      ? c.from("validations").select("task_id, kind, result, evidence_category, summary").in("execution_id", execIds)
      : Promise.resolve({ data: [] as never[] }),
    c.from("approvals").select("task_id, reason").eq("status", "pending").in("task_id", (tasks ?? []).map((t) => t.id)),
    c.from("task_dependencies").select("task_id, depends_on_task_id").in("task_id", (tasks ?? []).map((t) => t.id)),
  ]);

  const inScope = (t: { id: string; risk_level: string }) =>
    run.allowed_risk_levels.includes(t.risk_level) && (!run.authorized_task_ids || run.authorized_task_ids.includes(t.id));
  const scoped = (tasks ?? []).filter(inScope);
  const keyOf = new Map((tasks ?? []).map((t) => [t.id, t.key]));
  const execCount = (taskId: string) => (execs ?? []).filter((e) => e.task_id === taskId).length;
  const interruptions = (execs ?? []).filter((e) => e.status === "interrupted");
  const statusOf = new Map((tasks ?? []).map((t) => [t.id, t.status]));
  const downstream = (taskId: string) => (deps ?? []).filter((d) => d.depends_on_task_id === taskId).map((d) => keyOf.get(d.task_id)!);

  const ai = (costs ?? []).filter((x) => x.kind === "ai_tokens").reduce((s, x) => s + Number(x.cost_usd), 0);
  const compute = (costs ?? []).filter((x) => x.kind !== "ai_tokens").reduce((s, x) => s + Number(x.cost_usd), 0);

  const count = (s: string) => scoped.filter((t) => t.status === s).length;
  const complete = count("complete");
  // Written for the owner, who is usually not an engineer: step names, not codes, and everyday words.
  const name = (t: { title: string }) => `"${t.title}"`;
  const titleOfKey = new Map((tasks ?? []).map((t) => [t.key, t.title]));
  const names = (keys: string[]) => keys.map((k) => `"${titleOfKey.get(k) ?? k}"`).join(", ");
  const toolsFor = (ds: string[]) => [
    ds.some((d) => ["schematic", "pcb_layout", "manufacturing", "enclosure"].includes(d)) ? "the circuit and board tools on the design computer (check that Docker Desktop is running there)" : null,
    ds.includes("sourcing") ? "a parts service (the DigiKey or Mouser keys on the design computer)" : null,
  ].filter(Boolean).join(" and ") || "the design computer";
  const parts = [`${complete} of ${scoped.length} steps done`];
  if (count("awaiting_approval")) parts.push(`${count("awaiting_approval")} waiting for your OK`);
  if (count("blocked")) parts.push(`${count("blocked")} waiting for something`);
  if (count("failed")) parts.push(`${count("failed")} couldn't finish`);
  if (count("ready")) parts.push(`${count("ready")} not started yet`);

  const next: string[] = [];
  for (const t of scoped) {
    const down = downstream(t.id).filter((k) => k);
    const unblocks = down.length ? ` (then ${names(down)} can go ahead)` : "";
    if (t.status === "awaiting_approval") next.push(`Look at ${name(t)} and give your OK${unblocks}.`);
    else if (t.status === "blocked") next.push(`${name(t)} is waiting: ${t.blocker_reason ?? "see the step's activity"}`);
    else if (t.status === "failed") next.push(`${name(t)} couldn't finish: ${t.blocker_reason ?? "see the step's activity"}. Try it again once the cause is fixed, or give it guidance.`);
  }
  const gated = scoped.filter((t) => t.status === "ready" && locked.has(t.stage));
  if (gated.length && currentStage) {
    next.push(`Sign off ${currentStage} (${STAGE_NAMES[currentStage] ?? currentStage}) on the Stages page to continue: ` +
      `${gated.map(name).join(", ")} ${gated.length === 1 ? "waits" : "wait"} for it, then continue the run.`);
  }
  if (waitingFor.length) {
    const keys = scoped.filter((t) => t.status === "ready" && waitingFor.includes(t.discipline)).map((t) => t.key);
    next.push(`${names(keys)} ${keys.length === 1 ? "needs" : "need"} ${toolsFor(waitingFor)}; then continue the run.`);
  }
  for (const t of (tasks ?? []).filter((x) => !inScope(x) && x.status === "ready")) {
    next.push(`${name(t)} wasn't part of this run (${t.risk_level === "critical" ? "critical steps need the owner" : `${t.risk_level} risk`}); include it in a later run if you want it done.`);
  }
  if (!next.length && complete === scoped.length) next.push("Every step in this run is done.");

  const finalStatus: RunReport["final_status"] =
    run.status === "canceled" ? "canceled"
    : run.status === "stopped" ? "stopped"
    : run.status === "failed" ? "failed"
    : complete === scoped.length ? "completed" : "stopped";

  return {
    version: 1,
    generated_at: new Date().toISOString(),
    headline: parts.join("; ") + ".",
    final_status: finalStatus,
    stop_reason: run.stop_reason ?? (finalStatus === "stopped" && run.status === "running"
      ? (gated.length && currentStage ? `Waiting for ${currentStage} sign-off.`
         : waitingFor.length ? `Waiting for ${toolsFor(waitingFor)}.`
                           : "Nothing more can run without your input.") : null),
    tasks: scoped.map((t) => ({
      id: t.id, key: t.key, title: t.title, discipline: t.discipline, status: t.status, attempts: t.attempts,
      blocker_reason: t.blocker_reason, executions: execCount(t.id),
      interruptions: interruptions.filter((e) => e.task_id === t.id).length,
    })),
    outputs: (versions ?? [])
      .filter((v) => v.status === "committed" || (v.status === "scratch" && v.validated_at && statusOf.get(v.produced_by_task_id!) === "awaiting_approval"))
      .map((v) => ({
        task_key: keyOf.get(v.produced_by_task_id!) ?? "?",
        artifact: (v.artifacts as unknown as { name: string }).name,
        version: v.version,
        status: v.status === "committed" ? "committed" as const : "awaiting_approval" as const,
        version_id: v.id, storage_path: v.storage_path, summary: v.summary,
      })),
    checks: (checks ?? []).map((v) => ({ task_key: keyOf.get(v.task_id!) ?? "?", kind: v.kind, result: v.result,
                                         evidence_category: v.evidence_category, summary: v.summary })),
    open_approvals: (approvals ?? []).map((a) => ({ task_key: keyOf.get(a.task_id!) ?? "?", reason: a.reason })),
    recoveries: interruptions.map((e) => ({ task_key: keyOf.get(e.task_id) ?? "?", execution_id: e.id, note: e.error ?? "interrupted" })),
    costs: { ai_usd: round(ai), compute_usd: round(compute), max_ai_usd: Number(run.max_ai_spend_usd), max_compute_usd: Number(run.max_compute_spend_usd) },
    next_steps: next,
  };
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
