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
  // Answers count from when the plan being continued was written: for an addendum, the plan it continues (v13 for v13B,
  // v13C...), so older answers that later plans already carried are not raised again.
  const { data: base } = stand ? await supabase.from("plans").select("created_at").eq("project_id", projectId).eq("version", stand.situation.of_version).maybeSingle() : { data: null };
  const answers = await ownerAnswers(supabase, projectId, previous, (base?.created_at as string | undefined) ?? previous?.created_at);
  if (!previous && answers.all.length) request.context = `${request.context ?? ""}\n\nThe owner's answers to the team's questions:\n${answers.all.join("\n")}`.trim();
  if (previous) {
    request.revise_from = { version: previous.version, summary: previous.summary, tasks: previous.tasks, deferred: previous.deferred, assumptions: previous.assumptions };
    request.changes = [...(loaded.changes?.items ?? []), ...answers.changes];
    request.changed_refs = active.filter((r) => r.created_at <= previous.created_at && r.updated_at > previous.created_at).map((r) => r.ref_code);
    if (stand) {
      // A finished step whose question was answered afterwards is not locked: the plan may rework it to follow the answer.
      const late = new Set(answers.lateKeys);
      request.addendum = { ...stand.situation, done_keys: stand.situation.done_keys.filter((k) => !late.has(k)),
        task_states: stand.situation.task_states.map((l) => late.has(l.split(":")[0] ?? "") ? `${l} (but the owner answered its question afterwards; rework it if the answer differs)` : l) };
    }
  }
  return { problem: null, request, active, stand, previous } as const;
}

const clip = (s: string | null | undefined, n: number) => { const t = (s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/**
 * The owner's answers on the Questions page, for the plan. A fresh plan gets them all as context. A revision or "Plan
 * the way forward" gets, as changes, every answer given since the previous plan was made, and every answer given after
 * the step that asked it had already finished on the team's recommendation: that step (and what builds on it) is done
 * again when the answer differs, so the design follows the owner's choice instead of the assumption.
 */
async function ownerAnswers(supabase: Supabase, projectId: string, previous: { id: string; created_at: string } | null, since?: string) {
  const { data } = await supabase.from("project_questions").select("question, recommendation, answer, answered_at, task_id")
    .eq("project_id", projectId).eq("status", "answered").order("answered_at", { ascending: false }).limit(80);
  const rows = (data ?? []).reverse();
  const all = rows.map((q) => `- Q: ${clip(q.question, 300)} A: ${clip(q.answer, 500)}`);
  if (!previous || !rows.length) return { all, changes: [] as string[], lateKeys: [] as string[] };
  const ids = [...new Set(rows.map((q) => q.task_id).filter((id): id is string => !!id))];
  const { data: asked } = ids.length ? await supabase.from("tasks").select("id, key").in("id", ids) : { data: [] };
  const keyOf = new Map((asked ?? []).map((t) => [t.id as string, t.key as string]));
  const { data: done } = await supabase.from("tasks").select("key, completed_at, reused_from_task_id").eq("plan_id", previous.id).eq("status", "complete");
  // A step carried over from an earlier plan was really done when the step it took the work from finished.
  type Done = { key: string; completed_at: string | null; reused_from_task_id: string | null };
  const rowsDone = (done ?? []) as Done[];
  const origin = new Map(rowsDone.map((t) => [t.key, t]));
  for (let hop = 0; hop < 10; hop++) {
    const from = [...origin.values()].map((t) => t.reused_from_task_id).filter((id): id is string => !!id);
    if (!from.length) break;
    const { data: older } = await supabase.from("tasks").select("id, completed_at, reused_from_task_id").in("id", from);
    const byId = new Map(((older ?? []) as (Omit<Done, "key"> & { id: string })[]).map((t) => [t.id, t]));
    for (const [key, t] of origin) {
      const o = t.reused_from_task_id ? byId.get(t.reused_from_task_id) : undefined;
      origin.set(key, o ? { key, completed_at: o.completed_at, reused_from_task_id: o.reused_from_task_id } : { ...t, reused_from_task_id: null });
    }
  }
  const finishedAt = new Map([...origin.values()].map((t) => [t.key, t.completed_at]));
  const changes: string[] = [], lateKeys: string[] = [];
  for (const q of rows) {
    const key = q.task_id ? keyOf.get(q.task_id) : undefined;
    const fin = key ? finishedAt.get(key) : undefined;
    const late = !!fin && !!q.answered_at && q.answered_at > fin && (!since || q.answered_at > since);
    if (late) {
      lateKeys.push(key!);
      changes.push(`The owner answered after step ${key} had finished: "${clip(q.question, 300)}" Answer: "${clip(q.answer, 500)}". ` +
        `The step went ahead on the recommendation "${clip(q.recommendation, 300)}". If the answer differs from that, return ${key} changed ` +
        `(same key, its description saying what the answer changes) so it is done again following the answer, and change the later steps the answer also affects.`);
    } else if (q.answered_at && q.answered_at > previous.created_at) {
      changes.push(`The owner answered: "${clip(q.question, 300)}" Answer: "${clip(q.answer, 500)}". Make the plan follow it.`);
    }
  }
  return { all, changes, lateKeys: [...new Set(lateKeys)] };
}

/**
 * A draft written by an earlier "Revise and Update Plan" that already has everything this one would add: the same plan
 * in use, the same changes and answers, nothing new since. Then there is nothing to revise: the owner approves that
 * draft instead of waiting for an identical one. Drafts made by a chat change are not counted (they changed one step).
 */
export async function upToDateDraft(supabase: Supabase, projectId: string, request: PlanRequestPayload): Promise<{ id: string; version: number } | null> {
  const inUse = request.revise_from?.version;
  if (!inUse || !request.addendum) return null;
  const { data: drafts } = await supabase.from("plans").select("id, version, status, generator").eq("project_id", projectId)
    .in("status", ["draft", "awaiting_approval"]).gt("version", inUse).order("version", { ascending: false }).limit(5);
  const same = (a: unknown, b: unknown) => JSON.stringify([...((a as string[] | undefined) ?? [])].sort()) === JSON.stringify([...((b as string[] | undefined) ?? [])].sort());
  for (const d of drafts ?? []) {
    const g = (d.generator ?? {}) as { request_id?: string; chat_change?: unknown; archived_at?: string; revised_from_version?: number };
    if (!g.request_id || g.chat_change || g.archived_at) continue;
    const { data: r } = await supabase.from("plan_requests").select("payload").eq("id", g.request_id).maybeSingle();
    const p = (r?.payload ?? null) as PlanRequestPayload | null;
    if (!p?.addendum || p.revise_from?.version !== inUse) continue;
    if (same(p.changes, request.changes) && same(p.changed_refs, request.changed_refs) && same(p.input_ids, request.input_ids)
        && same(p.addendum.done_keys, request.addendum.done_keys) && p.requirements.length === request.requirements.length) {
      return { id: d.id as string, version: d.version as number };
    }
  }
  return null;
}
