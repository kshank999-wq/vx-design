import "server-only";
import type { createClient } from "./supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * What is actually happening in a project, read from the database: which workers are connected, what each run and plan
 * request is waiting on, which worker holds which step, and anything that looks stuck, each with its likely cause and fix.
 * The run page, the plan card and the chat all use it, so they tell the same story. Read with the member's own client:
 * runs and steps are hidden from clients by row security, so a client sees only what they may see.
 */

/** A worker is connected when it checked in within this long (workers check in every few seconds while idle). */
export const ONLINE_MS = 90_000;

export interface FleetWorker { id: string; label: string; disciplines: string[]; lastSeen: string; online: boolean }
export interface Fleet { online: FleetWorker[]; lastSeen: string | null }

/** A plain name for a worker: the KiCad worker, a design worker, or a subscriber's own computer (VX Design app). */
export function workerLabel(id: string, tools: Record<string, unknown> | null): string {
  const short = id.replace(/^device:/, "").slice(0, 8);
  if (id.startsWith("device:")) return `VX Design app ${short}`;
  return tools?.kicad ? `KiCad worker ${short}` : `design worker ${short}`;
}

export async function fleet(supabase: Supabase): Promise<Fleet> {
  const { data } = await supabase.from("workers").select("id, tools, disciplines, last_seen_at").order("last_seen_at", { ascending: false }).limit(30);
  const rows = (data ?? []) as { id: string; tools: Record<string, unknown> | null; disciplines: string[] | null; last_seen_at: string }[];
  const cutoff = Date.now() - ONLINE_MS;
  const all = rows.map((w) => ({ id: w.id, label: workerLabel(w.id, w.tools), disciplines: w.disciplines ?? [], lastSeen: w.last_seen_at,
                                 online: new Date(w.last_seen_at).getTime() >= cutoff }));
  return { online: all.filter((w) => w.online), lastSeen: rows[0]?.last_seen_at ?? null };
}

/** "6 days", "3 hours", "12 minutes", "40 seconds". */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const [n, unit] = s >= 86400 ? [Math.floor(s / 86400), "day"] : s >= 3600 ? [Math.floor(s / 3600), "hour"] : s >= 60 ? [Math.floor(s / 60), "minute"] : [s, "second"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
export const ago = (iso: string | null) => (iso ? `${span(Date.now() - new Date(iso).getTime())} ago` : "never");

export interface StepOnWorker { execId: string; taskKey: string; title: string; worker: string; heartbeatAge: string; stale: boolean }
export interface RunDiagnosis {
  id: string; name: string; status: string; age: string;
  steps: StepOnWorker[];
  /** Steps ready to start that no connected worker can do, by discipline. */
  uncovered: string[];
  ready: number;
  /** Connected workers able to take at least one of this run's ready or running steps. */
  able: FleetWorker[];
}
export interface Diagnosis { fleet: Fleet; planRequest: { status: string; age: string; worker: string | null; what: string } | null; runs: RunDiagnosis[]; findings: string[] }

/** Look at one run: who holds which step, what is ready, and whether anyone connected can do it. */
export async function diagnoseRun(supabase: Supabase, run: { id: string; name?: string | null; status: string; created_at: string; plan_id: string }, f: Fleet): Promise<RunDiagnosis> {
  const [{ data: execs }, { data: tasks }, { data: workers }] = await Promise.all([
    supabase.from("executions").select("id, task_id, worker_id, heartbeat_at, started_at, lease_seconds, status").eq("run_id", run.id).eq("status", "running"),
    supabase.from("tasks").select("id, key, title, discipline, status").eq("plan_id", run.plan_id),
    supabase.from("workers").select("id, tools"),
  ]);
  const taskOf = new Map((tasks ?? []).map((t) => [t.id as string, t]));
  const toolsOf = new Map((workers ?? []).map((w) => [w.id as string, w.tools as Record<string, unknown> | null]));
  const steps = (execs ?? []).map((e) => {
    const t = taskOf.get(e.task_id as string);
    const beat = (e.heartbeat_at ?? e.started_at) as string | null;
    const age = beat ? Date.now() - new Date(beat).getTime() : Infinity;
    return { execId: e.id as string, taskKey: (t?.key as string) ?? "?", title: (t?.title as string) ?? "a step",
             worker: e.worker_id ? workerLabel(e.worker_id as string, toolsOf.get(e.worker_id as string) ?? null) : "no worker",
             heartbeatAge: beat ? ago(beat) : "never", stale: age > Math.max(120, Number(e.lease_seconds ?? 120)) * 1000 };
  });
  const readyTasks = (tasks ?? []).filter((t) => t.status === "ready");
  const can = new Set(f.online.flatMap((w) => w.disciplines));
  const uncovered = [...new Set(readyTasks.map((t) => t.discipline as string).filter((d) => !can.has(d)))];
  const needed = new Set([...readyTasks, ...(tasks ?? []).filter((t) => t.status === "running")].map((t) => t.discipline as string));
  const able = f.online.filter((w) => w.disciplines.some((d) => needed.has(d)));
  return { id: run.id, name: run.name ?? "Run", status: run.status, age: span(Date.now() - new Date(run.created_at).getTime()), steps, uncovered,
           ready: readyTasks.length, able };
}

/** The whole project: workers, the plan being written, every active run, and plain findings (problem, cause, fix). */
export async function diagnose(supabase: Supabase, projectId: string): Promise<Diagnosis> {
  const [f, { data: pr }, { data: runs }] = await Promise.all([
    fleet(supabase),
    supabase.from("plan_requests").select("status, created_at, claimed_by, claimed_at, revise:payload->revise_from->version, addendum:payload->addendum->of_version")
      .eq("project_id", projectId).in("status", ["queued", "running"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("runs").select("id, name, status, created_at, plan_id").eq("project_id", projectId).in("status", ["pending", "running", "paused"]).order("created_at", { ascending: false }),
  ]);
  const findings: string[] = [];
  const offline = !f.online.length;
  if (offline) findings.push(`No worker is connected (the last one checked in ${ago(f.lastSeen)}), so nothing can start or continue. `
    + "Fix: start the workers (Docker Desktop on the design computer, or the VX Design app); waiting work starts by itself when they connect.");
  let planRequest: Diagnosis["planRequest"] = null;
  if (pr) {
    const what = pr.addendum ? `a revision and update of plan v${pr.revise ?? pr.addendum}` : pr.revise ? `an update of plan v${pr.revise}` : "a new plan";
    planRequest = { status: pr.status as string, age: span(Date.now() - new Date(pr.created_at as string).getTime()), worker: (pr.claimed_by as string | null) ?? null, what };
    const waited = Date.now() - new Date(pr.created_at as string).getTime();
    if (pr.status === "queued" && waited > 3 * 60_000)
      findings.push(`Writing ${what} has waited ${planRequest.age} without a worker picking it up${offline ? " because no worker is connected" : ""}. `
        + `Fix: ${offline ? "start the workers, or " : ""}press Cancel on the plan card (or Stop everything) and request it again.`);
    if (pr.status === "running" && pr.claimed_at && Date.now() - new Date(pr.claimed_at as string).getTime() > 30 * 60_000)
      findings.push(`Writing ${what} has been with ${pr.claimed_by} for over 30 minutes; it is probably stuck. Fix: Cancel it and request it again.`);
  }
  const out: RunDiagnosis[] = [];
  for (const r of runs ?? []) {
    const d = await diagnoseRun(supabase, r as never, f);
    out.push(d);
    if (r.status === "paused") { findings.push(`${d.name} is paused: press Resume on its page to carry on.`); continue; }
    for (const s of d.steps.filter((x) => x.stale))
      findings.push(`${d.name}: step ${s.taskKey} ("${s.title}") is held by ${s.worker}, which last reported ${s.heartbeatAge}. It is probably stuck; `
        + "it is handed to another worker once its lease runs out. Fix if it does not move: Stop everything, then Start it again (finished work is kept).");
    if (!d.steps.length && d.ready && !offline && d.uncovered.length === d.ready)
      findings.push(`${d.name}: ${d.ready} step(s) are ready but no connected worker can do ${d.uncovered.join(", ")}. Fix: start a worker with those tools (the KiCad worker for circuit, board and manufacturing steps).`);
    if (!d.steps.length && !d.ready && r.status === "running")
      findings.push(`${d.name}: nothing is running and no step is ready to start: everything left waits on an approval, an answer or a stuck step. Open the run to see what it waits on.`);
  }
  return { fleet: f, planRequest, runs: out, findings };
}

/** The diagnosis as text for the chat. */
export function diagnosisText(d: Diagnosis): string {
  const L: string[] = ["\nDIAGNOSTICS (live state of the system, read just now):"];
  L.push(d.fleet.online.length ? `- Connected workers (${d.fleet.online.length}): ${d.fleet.online.map((w) => `${w.label} [${w.disciplines.join(", ")}]`).join("; ")}`
                               : `- Connected workers: none (last check-in ${ago(d.fleet.lastSeen)})`);
  L.push(d.planRequest ? `- Plan being written: ${d.planRequest.what}, ${d.planRequest.status === "queued" ? "waiting for a worker" : `with ${d.planRequest.worker}`} for ${d.planRequest.age}`
                       : "- Plan being written: none");
  if (!d.runs.length) L.push("- Active runs: none");
  for (const r of d.runs) {
    L.push(`- Run "${r.name}" (${r.status}, started ${r.age} ago): ${r.steps.length} step(s) running, ${r.ready} ready to start, ${r.able.length} connected worker(s) able to take it`);
    for (const s of r.steps) L.push(`    - ${s.taskKey} "${s.title}" on ${s.worker}, last report ${s.heartbeatAge}${s.stale ? " (STALE)" : ""}`);
    if (r.uncovered.length) L.push(`    - ready but no connected worker can do: ${r.uncovered.join(", ")}`);
  }
  L.push("- Findings:");
  for (const x of d.findings) L.push(`    - ${x}`);
  if (!d.findings.length) L.push("    - nothing looks wrong");
  return L.join("\n");
}
