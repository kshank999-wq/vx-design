import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { words } from "@/lib/words";
import { getLocale } from "@/lib/i18n";
import { proposalStates } from "@/lib/plan-proposals";
import { ReadMore } from "@/components/ReadMore";
import { SectionTabs } from "@/components/SectionTabs";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ElapsedClock } from "@/components/ElapsedClock";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { PlainSummary } from "@/components/PlainSummary";
import { requireUser } from "@/lib/auth";
import { continueRun, continueThisRun, controlRun, decideTask, deferStep, guideStep, raiseBudget, raiseStepBudget, restartRun, retryStepAndContinue, sendRunGuidance, setAutoApprove, skipStep, undeferStep } from "./actions";
import { DictateButton } from "@/components/VoiceTools";
import { RunChat } from "@/components/RunChat";
import { RunsSide } from "@/components/RunsSide";
import { stepSuggestions } from "@/lib/step-suggestions";
import { estimateProgress, typicalSeconds } from "@/lib/step-progress";
import { runLabel, runNumbers } from "@/lib/run-label";

interface Report {
  headline: string;
  final_status: string;
  stop_reason: string | null;
  generated_at: string;
  outputs: { task_key: string; artifact: string; version: number; status: string; version_id: string; storage_path: string; summary: string | null }[];
  checks: { task_key: string; kind: string; result: string; evidence_category: string; summary: string }[];
  open_approvals: { task_key: string; reason: string }[];
  recoveries: { task_key: string; execution_id: string; note: string }[];
  costs: { ai_usd: number; compute_usd: number; max_ai_usd: number; max_compute_usd: number };
  next_steps: string[];
}

const EXEC_STATE: Record<string, string> = { queued: "waiting to start", running: "working", succeeded: "finished", failed: "didn't finish", canceled: "stopped",
  timed_out: "took too long", interrupted: "paused, will carry on" };
const EVIDENCE: Record<string, string> = {
  unverified_assumption: "AI reasoning, not yet checked", deterministic_calculation: "calculated", cad_check: "checked in the design tools",
  datasheet_verified: "datasheet", simulation: "simulation", hardware_test: "hardware test",
};

/** Why a step failed, in everyday words; the technical message stays in the task's activity. */
function plainFailure(reason: string | null): string {
  const r = reason ?? "";
  if (/cut off at the \d+-token limit/.test(r)) return "the AI's answer ran too long to finish. VX Design now gives it more room and retries automatically.";
  if (/compiled grammar is too large|schema is too complex/i.test(r)) return "the answer format was too complex for the AI service. VX Design now handles this automatically.";
  if (/budget|cost cap/i.test(r)) return "it reached its spending limit.";
  if (/^interrupted \d+ times/.test(r)) return "its worker was stopped part-way through several times (for example by an update). Nothing is wrong with the work; continuing starts it again.";
  if (/not making progress|no progress/i.test(r)) return "repeated attempts were not getting closer to passing its checks.";
  if (/overloaded|529|timeout|ECONNRESET|5\d\d /i.test(r)) return "the AI service was busy or unreachable.";
  return r ? `${r.slice(0, 160)}${r.length > 160 ? "…" : ""}` : "no reason was recorded.";
}

export default async function RunPage({ params, searchParams }: {
  params: Promise<{ projectId: string; runId: string }>;
  searchParams: Promise<{ error?: string; notice?: string; guide?: string }>;
}) {
  const locale = await getLocale();
  const { RUN_STATE, fileName, result, risk, stepState, work } = words(locale);
  const { projectId, runId } = await params;
  const { error, notice, guide } = await searchParams;
  const { supabase, userId } = await requireUser();

  const { data: run } = await supabase.from("runs").select("*, plans(version), projects(name)")
    .eq("id", runId).eq("project_id", projectId).maybeSingle();
  if (!run) notFound();

  const [{ data: tasks }, { data: execs }, { data: costs }, { data: me }, { data: activeRuns }, { data: workers }] = await Promise.all([
    supabase.from("tasks").select("id, key, title, description, discipline, status, attempts, blocker_reason, risk_level, assigned_worker, position, plain_summary, deferred_at, deferred_note, budget_override_usd, skipped_at, skipped_note")
      .eq("plan_id", run.plan_id).order("position"),
    supabase.from("executions").select("id, task_id, attempt, status, worker_id, checkpoint_seq, resumed_from_id, started_at, finished_at, heartbeat_at, error, summary, compute_seconds")
      .eq("run_id", runId).order("created_at"),
    supabase.from("cost_events").select("kind, cost_usd").eq("run_id", runId),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("runs").select("id").eq("plan_id", run.plan_id).in("status", ["pending", "running", "paused"]),
    supabase.from("workers").select("id, disciplines, last_seen_at").gte("last_seen_at", new Date(Date.now() - 30_000).toISOString()),
  ]);
  const taskIds = (tasks ?? []).map((t) => t.id);
  const execIds = (execs ?? []).map((e) => e.id);
  const [{ data: approvals }, { data: versions }, { data: logs }] = await Promise.all([
    supabase.from("approvals").select("id, task_id, reason, status, response_note, requested_at").in("task_id", taskIds).order("requested_at"),
    supabase.from("artifact_versions").select("id, version, status, validated_at, storage_path, summary, produced_by_task_id, artifacts(name)")
      .in("produced_by_task_id", taskIds).order("version"),
    execIds.length
      ? supabase.from("execution_logs").select("id, execution_id, level, message, created_at").in("execution_id", execIds).order("id", { ascending: false }).limit(300)
      : Promise.resolve({ data: [] as { id: number; execution_id: string; level: string; message: string; created_at: string }[] }),
  ]);

  const role = me?.role ?? "viewer";
  const canControl = role === "owner" || role === "engineer";
  const canDecide = role === "owner" || role === "reviewer";
  const report = run.report as Report | null;
  const active = ["pending", "running", "paused"].includes(run.status);
  const isReplaced = run.status === "canceled" && /^Replaced by /.test(run.stop_reason ?? "");
  const live = active || !report;
  const inScope = (t: { id: string; risk_level: string }) =>
    (run.allowed_risk_levels as string[]).includes(t.risk_level) && (!run.authorized_task_ids || (run.authorized_task_ids as string[]).includes(t.id));
  const keyOf = new Map((tasks ?? []).map((t) => [t.id, t.key]));
  const titleOf = new Map((tasks ?? []).map((t) => [t.id, t.title]));
  const titleOfKey = new Map((tasks ?? []).map((t) => [t.key, t.title]));
  const aiUsd = (costs ?? []).filter((c) => c.kind === "ai_tokens").reduce((s, c) => s + Number(c.cost_usd), 0);
  const computeUsd = (costs ?? []).filter((c) => c.kind !== "ai_tokens").reduce((s, c) => s + Number(c.cost_usd), 0);
  const liveExecs = (execs ?? []).filter((e) => e.status === "running");
  // How long finished steps of each kind usually take in this project, for the progress estimates.
  const { data: doneRows } = liveExecs.length ? await supabase.from("executions").select("started_at, finished_at, tasks(discipline)")
    .eq("project_id", projectId).eq("status", "succeeded").order("created_at", { ascending: false }).limit(400) : { data: [] };
  const typical = typicalSeconds((doneRows ?? []).map((r) => ({ discipline: (r.tasks as unknown as { discipline: string } | null)?.discipline ?? "", started_at: r.started_at, finished_at: r.finished_at })));
  const waiting = (tasks ?? []).filter((t) => t.status === "awaiting_approval");
  const pendingApproval = new Map((approvals ?? []).filter((a) => a.status === "pending").map((a) => [a.task_id, a]));
  const outputsOf = (taskId: string) => (versions ?? []).filter((v) => v.produced_by_task_id === taskId
    && (v.status === "committed" || (v.status === "scratch" && v.validated_at)));
  const lastLog = new Map<string, string>();
  for (const l of logs ?? []) if (!lastLog.has(l.execution_id)) lastLog.set(l.execution_id, l.message);
  const taskStatus = new Map((tasks ?? []).map((t) => [t.id, t.status]));
  const { data: depRows } = await supabase.from("task_dependencies").select("task_id, depends_on_task_id").in("task_id", taskIds);
  // Something in scope could run now (e.g. after an approval): offer a follow-up run.
  const runnable = (tasks ?? []).filter((t) => t.status === "ready" && inScope(t)
    && (depRows ?? []).filter((d) => d.task_id === t.id).every((d) => taskStatus.get(d.depends_on_task_id) === "complete"));
  // What stopped the run, in plain terms, and what continuing will do about each.
  // Steps that could not finish: failed, or blocked only because their worker kept being stopped mid-step.
  const interrupted = (t: { status: string; blocker_reason: string | null }) => t.status === "blocked" && /^interrupted /.test(t.blocker_reason ?? "");
  const deferred = (tasks ?? []).filter((t) => t.deferred_at);
  const skipped = (tasks ?? []).filter((t) => t.skipped_at);
  const failed = (tasks ?? []).filter((t) => !t.deferred_at && (t.status === "failed" || interrupted(t)));
  const outOfScope = (tasks ?? []).filter((t) => t.status === "ready" && !inScope(t));
  const critical = outOfScope.filter((t) => t.risk_level === "critical" && !t.deferred_at);
  const heldBlocked = (tasks ?? []).filter((t) => t.status === "blocked" && !interrupted(t) && !t.deferred_at);
  // Guidance already given for the steps listed, and whether a newer run of this plan exists.
  const listedIds = [...new Set([...failed, ...critical, ...heldBlocked].map((t) => t.id))];
  const { data: guidance } = listedIds.length ? await supabase.from("task_guidance").select("task_id, note, created_at").in("task_id", listedIds).order("created_at") : { data: [] };
  // When another run of this plan is the one working, or is newer, this page points there instead of offering work.
  const { data: planRuns } = await supabase.from("runs").select("id, name, status, created_at").eq("plan_id", run.plan_id).order("created_at", { ascending: false }).limit(10);
  const activeHere = ["pending", "running", "paused"].includes(run.status);
  const workingElsewhere = activeHere ? null : (planRuns ?? []).find((r) => r.id !== runId && ["pending", "running", "paused"].includes(r.status)) ?? null;
  const superseded = workingElsewhere ?? (!activeHere && planRuns?.[0] && planRuns[0].id !== runId ? planRuns[0] : null);
  // The side menu: every run of the project, and what is being worked on in any of them.
  const [{ data: projectRuns }, { data: liveAll }] = await Promise.all([
    supabase.from("runs").select("id, name, status, stop_reason, created_at, plans(version)").eq("project_id", projectId).order("created_at", { ascending: false }).limit(200),
    supabase.from("executions").select("task_id, run_id, tasks(title)").eq("project_id", projectId).eq("status", "running"),
  ]);
  // Buttons for steps act through the run that is working, so they reach the work wherever this page is opened.
  const actRun = workingElsewhere?.id ?? runId;
  const nums = runNumbers(projectRuns ?? []);
  const label = (r: { id: string; name: string | null }) => runLabel(nums.get(r.id), r.name);
  const { count: openQuestions } = await supabase.from("project_questions").select("id", { count: "exact", head: true }).eq("project_id", projectId).eq("status", "open");
  const { data: chatMsgs } = await supabase.from("project_messages").select("id, author_kind, body, data").eq("project_id", projectId).order("id", { ascending: false }).limit(8);
  // Plans already drafted from a chat message, so its "Yes, update the plan" becomes a link to the draft.
  const proposals = await proposalStates(supabase, projectId, chatMsgs ?? []);
  const chatSteps = [
    ...failed.map((t) => ({ id: t.id, key: t.key, title: t.title, why: "could not finish" })),
    ...critical.map((t) => ({ id: t.id, key: t.key, title: t.title, why: "critical risk" })),
    ...waiting.map((t) => ({ id: t.id, key: t.key, title: t.title, why: "waiting for you" })),
    ...heldBlocked.map((t) => ({ id: t.id, key: t.key, title: t.title, why: "waiting on something" })),
  ];
  // The chat beside the run can address any step that is working or still to come, not only the ones in trouble.
  for (const t of tasks ?? []) {
    if (chatSteps.some((c) => c.id === t.id) || t.status === "complete") continue;
    chatSteps.push({ id: t.id, key: t.key, title: t.title, why: t.status === "running" ? "working now" : "still to come" });
  }
  // What each working step is for, and the guidance it follows, shown under it.
  const liveTaskIds = liveExecs.map((e) => e.task_id);
  // When nothing is being worked on (paused, between steps, stopped): the steps it stopped in the middle of and the ones
  // that come next, each with what it is for, so the page still says what the run is doing.
  const latestExec = new Map<string, { status: string; error: string | null }>();
  for (const e of execs ?? []) latestExec.set(e.task_id, { status: e.status, error: e.error });
  const pausedOn = (tasks ?? []).filter((t) => t.status !== "complete" && latestExec.get(t.id)?.status === "interrupted");
  const upcoming = [...pausedOn, ...runnable.filter((t) => !pausedOn.some((p) => p.id === t.id))].slice(0, 4);
  liveTaskIds.push(...upcoming.map((t) => t.id));
  const { data: liveGuidance } = liveTaskIds.length
    ? await supabase.from("task_guidance").select("task_id, note, created_at").in("task_id", liveTaskIds).order("created_at", { ascending: false })
    : { data: [] as { task_id: string; note: string; created_at: string }[] };
  const canContinue = canControl && !active && !(activeRuns ?? []).length && (runnable.length > 0 || waiting.length > 0 || failed.length > 0 || critical.length > 0)
    && !["canceled", "failed"].includes(run.status);
  // Ready work that no online worker can execute (e.g. schematic tasks without the KiCad worker).
  const online = new Set((workers ?? []).flatMap((w) => w.disciplines as string[]));
  const uncovered = run.status === "running" && (workers ?? []).length > 0
    ? [...new Set(runnable.map((t) => t.discipline).filter((d) => !online.has(d)))] : [];
  const noWorker = run.status === "running" && !(execs ?? []).length && Date.now() - new Date(run.created_at).getTime() > 20_000;

  const paths = [...new Set([...(versions ?? []).map((v) => v.storage_path), ...(report?.outputs ?? []).map((o) => o.storage_path)])];
  const { data: signed } = paths.length
    ? await supabase.storage.from("project-files").createSignedUrls(paths, 3600)
    : { data: [] as { path: string | null; signedUrl: string }[] };
  const urlOf = new Map<string | null, string | undefined>((signed ?? []).map((s) => [s.path, s.signedUrl ?? undefined]));
  const artifactName = (v: { artifacts: unknown }) => (v.artifacts as { name: string }).name;

  const UpcomingSteps = () => (
    <div className="upcoming" data-testid="upcoming-steps">
      <p className="small"><strong>{run.status === "paused" ? "Paused. When resumed it carries on with:" : active ? "Next up:" : "When the run continues, it carries on with:"}</strong></p>
      <ul className="live-tasks">{upcoming.map((t) => {
        const g = (liveGuidance ?? []).filter((n) => n.task_id === t.id);
        return (
          <li key={t.id} data-testid="upcoming-step">
            <span className="live-clock small">{pausedOn.some((p) => p.id === t.id) ? "paused" : "next"}</span>
            <span><strong>{t.title}</strong>
              <span className="muted small"> · {work(t.discipline)}{t.attempts ? ` · ${t.attempts} attempt${t.attempts > 1 ? "s" : ""} so far` : ""}</span>{t.attempts ? <HelpTip topic="attempts" /> : null}
              {t.description && <span className="live-goal" data-testid="live-goal"><ReadMore label={<strong>{pausedOn.some((p) => p.id === t.id) ? "What it was doing:" : "What it will do:"}</strong>} text={t.description} lines={3} /></span>}
              {g.length > 0 && <span className="live-goal live-guided"><ReadMore label={<strong>Following your guidance:</strong>} text={g[0]!.note} lines={2} /></span>}</span>
          </li>);
      })}</ul>
    </div>
  );

  return (
    <main className="run-page">
      <div className="run-chat-col">
        <RunChat locale={locale} projectId={projectId} steps={chatSteps} messages={[...(chatMsgs ?? [])].reverse()} selected={guide ?? null}
          action={sendRunGuidance.bind(null, projectId, actRun)} canWrite={role !== "viewer"} proposals={proposals} canDraft={canControl} />
      </div>
      <div className="run-main">
      <p className="crumbs">
        <Link href="/projects">Projects</Link> / <Link href={`/projects/${projectId}`}>{(run.projects as { name: string }).name}</Link> /{" "}
        <Link href={`/projects/${projectId}/plans/${run.plan_id}`}>Plan v{(run.plans as { version: number }).version}</Link> /
      </p>
      <div className="row spread">
        <div className="run-title">
          <span className={`run-light run-light-${isReplaced ? "replaced" : run.status}`} aria-hidden="true" />
          <h1>{label(run)}</h1>
          <span className={`run-state run-state-${isReplaced ? "replaced" : run.status}`} data-testid="run-status">{isReplaced ? "Replaced" : RUN_STATE[run.status] ?? run.status}</span>
        </div>
        <div className="row">
          {/* The page refreshes itself only while this run is working (or has not written its report yet). */}
          {live && !["canceled", "failed"].includes(run.status) && !workingElsewhere && <AutoRefresh quiet intervalMs={20000} />}
          {canControl && run.status === "running" && <form action={controlRun.bind(null, projectId, runId, "pause")} data-testid="pause-run"><SubmitButton variant="secondary" pendingText="Pausing…">⏸ Pause</SubmitButton></form>}
          {canControl && run.status === "paused" && <form action={controlRun.bind(null, projectId, runId, "resume")} data-testid="resume-run"><SubmitButton pendingText="Resuming…">▶ Resume</SubmitButton></form>}
          {canControl && !active && !(["canceled", "failed"].includes(run.status) && workingElsewhere) && (
            <form action={restartRun.bind(null, projectId, runId)} data-testid="restart-run">
              <SubmitButton pendingText="Restarting…">{["canceled", "failed"].includes(run.status) ? "↻ Start it again" : workingElsewhere ? "↻ Restart this run here" : "↻ Restart this run"}</SubmitButton>
            </form>
          )}
        </div>
      </div>
      <Banner error={error} notice={notice} />
      {active && (() => {
        const done = (tasks ?? []).filter((t) => t.status === "complete").length, total = (tasks ?? []).length;
        const aiMax = Number(run.max_ai_spend_usd), share = aiMax ? Math.min(1, aiUsd / aiMax) : 0;
        const taskOf = new Map((tasks ?? []).map((t) => [t.id, t]));
        const engineering = new Set((workers ?? []).filter((w) => (w.disciplines as string[]).includes("schematic")).map((w) => w.id));
        return (
          <section className={`live-panel live-${run.status}`} data-testid="live-panel" aria-live="polite">
            <div className="live-head">
              <span className="live-beacon" aria-hidden="true" />
              <div>
                <p className="live-title">{run.status === "paused" ? "Paused" : liveExecs.length ? `Working on ${liveExecs.length} step${liveExecs.length > 1 ? "s" : ""}` : run.status === "pending" ? "Starting" : "Between steps: starting the next one"}</p>
                <p className="live-sub">{done} of {total} steps done · {waiting.length ? <a href="#approvals"><strong>{waiting.length} waiting for your OK</strong></a> : "nothing waiting for you"} · {(workers ?? []).length ? "design computer connected" : "design computer not connected"} · updates every 20 s</p>
              </div>
            </div>
            {liveExecs.length > 0 && (
              <ul className="live-tasks">{liveExecs.map((e) => { const t = taskOf.get(e.task_id); return (
                <li key={e.id} data-testid="live-task">
                  <span className="live-clock"><ElapsedClock since={e.started_at ?? run.created_at} /></span>
                  <span><strong>{t?.title ?? keyOf.get(e.task_id)}</strong>
                    <span className="muted small"> · {work(t?.discipline)} · {engineering.has(e.worker_id) ? "on the design computer" : "on the helper computer"}{e.attempt > 1 ? ` · try ${e.attempt}` : ""}</span>
                    {lastLog.get(e.id) && <span className="live-step">{lastLog.get(e.id)}</span>}
                    {t?.description && <span className="live-goal" data-testid="live-goal"><ReadMore label={<strong>What it is doing:</strong>} text={t.description} lines={3} /></span>}
                    {(() => { const g = (liveGuidance ?? []).filter((n) => n.task_id === e.task_id);
                      return g.length > 0 && <span className="live-goal live-guided" data-testid="live-guidance"><ReadMore label={<strong>Following your guidance:</strong>} text={g[0]!.note + (g.length > 1 ? ` (and ${g.length - 1} earlier note${g.length > 2 ? "s" : ""})` : "")} lines={2} /></span>; })()}
                    {(() => { const pr = estimateProgress({ discipline: t?.discipline ?? "", startedAt: e.started_at, lastLog: lastLog.get(e.id) ?? null, typical: typical.get(t?.discipline ?? "") });
                      return (<span className="step-progress" data-testid="step-progress" title="An estimate from how long steps like this usually take and, for steps that work in rounds, which round it is on.">
                        <span className={`step-bar${pr.slow ? " slow" : ""}`}><span style={{ width: `${pr.pct}%` }} /></span>
                        <span className="small muted">{pr.label} (estimate)</span></span>); })()}</span>
                </li>); })}</ul>
            )}
            {liveExecs.length === 0 && upcoming.length > 0 && <UpcomingSteps />}
            <div className="live-spend">
              <span className="small">AI used so far <strong>${aiUsd.toFixed(2)}</strong> of your ${aiMax.toFixed(2)} limit</span>
              <span className="live-bar"><span style={{ width: `${share * 100}%`, background: share >= 0.8 ? "var(--danger, #b42318)" : undefined }} /></span>
              {canControl && (
                <form className="row tight" action={raiseBudget.bind(null, projectId, runId)}>
                  <label className="inline small">AI limit $<input name="ai" type="number" min={aiMax} step="any" defaultValue={aiMax} style={{ width: "6em" }} /></label>
                  <label className="inline small">computer time limit $<input name="compute" type="number" min={Number(run.max_compute_spend_usd)} step="any" defaultValue={Number(run.max_compute_spend_usd)} style={{ width: "5em" }} /></label>
                  <SubmitButton variant="secondary" pendingText="Raising…">Raise the limits</SubmitButton>
                </form>
              )}
            </div>
            {canControl && (
              <div className="row tight small" data-testid="auto-approve">
                {(run.stop_conditions as { auto_approve?: boolean })?.auto_approve
                  ? <><span><strong>Running straight through:</strong> results that pass VX Design's checks are accepted without stopping to ask you.</span>
                      <form action={setAutoApprove.bind(null, projectId, runId, false)}><SubmitButton variant="secondary" pendingText="…">Ask me before accepting results</SubmitButton></form></>
                  : <><span>Stops to ask you before accepting each result.</span>
                      <form action={setAutoApprove.bind(null, projectId, runId, true)}><SubmitButton variant="secondary" pendingText="…">Run straight through (overnight)</SubmitButton></form></>}
              </div>
            )}
            {share >= 0.8 && <p className="small" data-testid="budget-warning"><strong>Almost at your AI limit:</strong> the run stops when it reaches ${aiMax.toFixed(2)}. Raise the limit to keep it going.</p>}
          </section>
        );
      })()}
      {run.stop_reason && <p className="banner banner-warn">{isReplaced ? "" : "Stopped: "}{run.stop_reason}{!isReplaced && <HelpTip topic="why-a-run-stops" />}{/Plan limit|allowance/i.test(run.stop_reason) && <> <Link className="btn" href="/admin/accounts">Change the account&apos;s plan</Link></>}{/budget reached/.test(run.stop_reason) && canControl && <> <form className="row tight" style={{ display: "inline-flex", marginLeft: 8 }} action={raiseBudget.bind(null, projectId, runId)}>
        <input name="ai" type="number" min={Number(run.max_ai_spend_usd)} defaultValue={Number(run.max_ai_spend_usd) * 2} style={{ width: "6em" }} aria-label="New AI budget" />
        <input type="hidden" name="compute" value={Number(run.max_compute_spend_usd)} />
        <SubmitButton pendingText="…">Raise the limit and continue</SubmitButton></form></>}</p>}
      {!active && !superseded && upcoming.length > 0 && <section className="card upcoming-card"><UpcomingSteps /></section>}
      {superseded && (
        <p className="banner banner-warn" data-testid="older-run">{workingElsewhere ? <>The work is going on in {label(workingElsewhere)} right now. </> : <>This is an earlier run. Work continues in the latest one. </>}
          <Link className="btn" href={`/projects/${projectId}/runs/${superseded.id}`}>{workingElsewhere ? "Open the run that is working →" : "Open the latest run →"}</Link>
          {workingElsewhere && canControl && <span className="small"> Restarting this run instead stops that one (its finished work is kept).</span>}</p>
      )}
      {(failed.length > 0 || outOfScope.length > 0 || waiting.length > 0 || heldBlocked.length > 0 || (openQuestions ?? 0) > 0 || deferred.length > 0 || skipped.length > 0 || canContinue) && (() => {
        const issue = (t: { id: string; key: string; title: string; discipline: string; blocker_reason: string | null; budget_override_usd: number | null }, kind: "failed" | "critical" | "waiting_outside", reason: string) => {
          const open = guide === t.key;
          const notes = (guidance ?? []).filter((g) => g.task_id === t.id);
          const retryable = kind === "failed";
          return (
            <article key={`${kind}-${t.id}`} id={`issue-${t.key}`} className={`card issue issue-${kind}`} data-testid="issue" data-task={t.key}>
              <div className="issue-head">
                <span className={`issue-badge issue-badge-${kind}`}>{kind === "failed" ? "Could not finish" : kind === "critical" ? "Critical risk: not in this run" : "Waiting on something outside the design"}</span>
                <h3>{t.title}</h3>
              </div>
              <p className="issue-reason"><strong>The problem:</strong> {reason}</p>
              {notes.length > 0 && <div className="issue-notes small"><strong>Your guidance so far:</strong><ul>{notes.map((g, i) => <li key={i}>{g.note} <span className="muted">({new Date(g.created_at).toLocaleString("en-US")})</span></li>)}</ul></div>}
              {canControl && retryable && (() => {
                const ideas = stepSuggestions(t.blocker_reason, notes.map((g) => g.note));
                return ideas.length > 0 && (
                  <div className="issue-suggest" data-testid="suggestions">
                    <p className="small"><strong>Suggested fixes</strong> (one click saves it as guidance and tries again):</p>
                    <div className="row tight wrap">
                      {ideas.map((s) => (
                        <form key={s.label} action={guideStep.bind(null, projectId, actRun, t.id)}>
                          <input type="hidden" name="note" value={s.note} /><input type="hidden" name="then" value="retry" />
                          <SubmitButton className="btn btn-suggest" pendingText="Starting…" title={s.note}>✓ {s.label}</SubmitButton>
                        </form>))}
                    </div>
                  </div>);
              })()}
              {canControl && (
                <div className="issue-actions">
                  {retryable && /cost cap was reached/.test(t.blocker_reason ?? "") ? (
                    <form className="row tight" action={raiseStepBudget.bind(null, projectId, actRun, t.id)}>
                      <label className="inline small">Limit for this step $<input name="usd" type="number" min={1} max={1000} step="any"
                        defaultValue={Math.max(Number(/of \$([\d.]+)/.exec(t.blocker_reason ?? "")?.[1] ?? 20) * 2, Number(t.budget_override_usd ?? 0))} style={{ width: "5em" }} /></label>
                      <SubmitButton pendingText="Starting…">↻ Raise it and try again</SubmitButton></form>
                  ) : retryable && <form action={retryStepAndContinue.bind(null, projectId, actRun, t.id)}><SubmitButton pendingText="Starting…">↻ Try again</SubmitButton></form>}
                  {kind === "failed" && (
                    <form action={skipStep.bind(null, projectId, actRun, t.id)} data-testid="skip-step"><input type="hidden" name="note" value="" />
                      <SubmitButton variant="secondary" pendingText="Moving on…">⏭ Put on hold and move on</SubmitButton></form>
                  )}
                  {kind === "critical" && role === "owner" && (
                    <form action={continueThisRun.bind(null, projectId, runId)}>
                      <input type="hidden" name="ai" value={Number(run.max_ai_spend_usd)} /><input type="hidden" name="include_critical" value="on" />
                      <input type="hidden" name="auto_approve" value={(run.stop_conditions as { auto_approve?: boolean })?.auto_approve ? "on" : ""} />
                      <SubmitButton pendingText="Including…">✓ Include it and continue</SubmitButton></form>
                  )}
                  {/Hardware test|built units/i.test(t.blocker_reason ?? "") && <Link className="btn btn-secondary" href={`/projects/${projectId}/validation`}>Open Validation</Link>}
                  <Link className={`btn ${open ? "" : "btn-secondary"}`} href={open ? `?#issue-${t.key}` : `?guide=${t.key}#issue-${t.key}`} data-testid="give-guidance">✎ {open ? "Close guidance" : "Give guidance"}</Link>
                  {kind !== "failed" && <form action={deferStep.bind(null, projectId, actRun, t.id)}><input type="hidden" name="note" value="" /><SubmitButton variant="secondary" pendingText="Saving…">⏸ Save for later</SubmitButton></form>}
                </div>
              )}
              {open && canControl && (
                <form className="issue-guide stack" action={guideStep.bind(null, projectId, actRun, t.id)} data-testid="guide-form">
                  <label className="small"><strong>Your guidance for this step</strong> (what to do differently, what to use, what to leave out)
                    <textarea id={`guide-${t.key}`} name="note" rows={3} required maxLength={4000} placeholder="e.g. Use the 4-layer board profile and keep the SoM in the middle" /></label>
                  <div className="row tight wrap">
                    {retryable && <SubmitButton name="then" value="retry" pendingText="Saving…">Save guidance and try again</SubmitButton>}
                    <SubmitButton variant={retryable ? "secondary" : "primary"} name="then" value="save" pendingText="Saving…">Save guidance only</SubmitButton>
                    <DictateButton target={`guide-${t.key}`} />
                  </div>
                  <p className="small muted">The design agent also answers in the chat on the left.</p>
                </form>
              )}
            </article>
          );
        };
        return (
          <div className="run-help">
          <section className="card todo" id="what-to-do" data-testid="what-to-do">
            <h2>What you need to do <HelpTip topic="what-you-need-to-do" /></h2>
            {!failed.length && !critical.length && !waiting.length && !(openQuestions ?? 0) && !heldBlocked.length && <p>{active || workingElsewhere ? "Nothing needs fixing: the work is going." : "Nothing needs fixing. Continue the run when you are ready."}</p>}
            {workingElsewhere && <p className="small muted">These buttons act on the run that is working ({label(workingElsewhere)}).</p>}
            <div className="issues">
              {failed.map((t) => issue(t, "failed", plainFailure(t.blocker_reason)))}
              {critical.map((t) => issue(t, "critical", "Runs leave out critical-risk work unless the project owner includes it. Including it lets the run do this step." + (role === "owner" ? "" : " Only the owner can include it.")))}
              {heldBlocked.map((t) => issue(t, "waiting_outside", t.blocker_reason ? t.blocker_reason.slice(0, 300) : "It waits for something outside the design work."))}
              {waiting.length > 0 && (
                <article className="card issue issue-waiting">
                  <div className="issue-head"><span className="issue-badge issue-badge-waiting">Waiting for you</span><h3>{waiting.length} result{waiting.length > 1 ? "s" : ""} to approve</h3></div>
                  <p className="issue-reason">VX Design checked {waiting.length > 1 ? "them" : "it"}; approving lets the work move on.</p>
                  <div className="issue-actions"><a className="btn" href="#approvals">Go to the approvals</a></div>
                </article>
              )}
              {(openQuestions ?? 0) > 0 && (
                <article className="card issue issue-waiting">
                  <div className="issue-head"><span className="issue-badge issue-badge-waiting">Questions</span><h3>{openQuestions} question{openQuestions! > 1 ? "s" : ""} for you</h3></div>
                  <p className="issue-reason">The work does not wait for them, but your answers guide every later step.</p>
                  <div className="issue-actions"><Link className="btn" href={`/projects/${projectId}/questions`}>Answer the questions</Link></div>
                </article>
              )}
            </div>
            {skipped.length > 0 && (
              <details className="issue-deferred small" data-testid="skipped">
                <summary>On hold ({skipped.length}): the steps after them carried on without their result</summary>
                <ul>{skipped.map((t) => <li key={t.id} className="row tight"><span>{t.title}{t.skipped_note ? ` (${t.skipped_note})` : ""}</span>
                  {canControl && <form action={retryStepAndContinue.bind(null, projectId, actRun, t.id)}><SubmitButton variant="secondary" pendingText="…">Do it now</SubmitButton></form>}</li>)}</ul>
              </details>
            )}
            {deferred.length > 0 && (
              <details className="issue-deferred small" data-testid="deferred">
                <summary>Saved for later ({deferred.length})</summary>
                <ul>{deferred.map((t) => <li key={t.id} className="row tight"><span>{t.title}</span>
                  {canControl && <form action={undeferStep.bind(null, projectId, actRun, t.id)}><SubmitButton variant="secondary" pendingText="Starting…">▶ Bring back and do it now</SubmitButton></form>}</li>)}</ul>
              </details>
            )}
            {canContinue ? (
              <form className="stack continue-all" id="continue-run" action={continueThisRun.bind(null, projectId, runId)} data-testid="continue-run">
                <SubmitButton pendingText="Continuing…">{failed.length || critical.length ? "▶ Fix everything above and continue the run" : waiting.length ? "▶ Approve what passed and continue" : "▶ Continue the run"}</SubmitButton>
                <p className="small muted">This {[failed.length ? `tries the ${failed.length} step(s) that could not finish again` : null, critical.length && role === "owner" ? "includes the critical-risk steps" : null,
                  "carries on with everything else"].filter(Boolean).join(", ")}.{deferred.length ? ` Steps saved for later are left alone.` : ""}</p>
                <p className="small" data-testid="run-budget">Spending limits for this run: AI ${Number(run.max_ai_spend_usd).toFixed(0)}, computer time ${Number(run.max_compute_spend_usd).toFixed(0)}. Change them under Options; every button on this page uses the same limits.</p>
                <details className="small"><summary>Options</summary>
                  <div className="row tight wrap" style={{ marginTop: 8 }}>
                    <label className="inline">AI limit $<input name="ai" type="number" min={Number(run.max_ai_spend_usd)} step="any" defaultValue={Number(run.max_ai_spend_usd)} style={{ width: "6em" }} /></label>
                    <label className="inline">computer time limit $<input name="compute" type="number" min={Number(run.max_compute_spend_usd)} step="any" defaultValue={Number(run.max_compute_spend_usd)} style={{ width: "5em" }} /></label>
                    <label className="inline"><input type="checkbox" name="auto_approve" defaultChecked /> run straight through (accept results that pass the checks)</label>
                    {failed.length > 0 && <label className="inline"><input type="checkbox" name="retry_failed" value="off" /> don&apos;t try the failed steps again</label>}
                    {critical.length > 0 && role === "owner" && <label className="inline"><input type="checkbox" name="include_critical" defaultChecked data-testid="include-critical" /> include the critical steps (only the owner can)</label>}
                  </div>
                </details>
                {runnable.length > 0 && <p className="small muted">Next up: {runnable.map((t) => t.title).slice(0, 4).join(", ")}{runnable.length > 4 ? ` and ${runnable.length - 4} more` : ""}.</p>}
              </form>
            ) : !canControl ? <p className="small muted">The project owner or an engineer continues the run.</p> : null}
          </section>
          </div>
        );
      })()}

      {uncovered.length > 0 && (
        <p className="banner banner-warn" data-testid="uncovered">
          The design computer can&apos;t do these steps right now: {uncovered.map((d) => work(d)).join(", ")}
          {uncovered.some((d) => ["schematic", "pcb_layout", "manufacturing", "enclosure"].includes(d)) ? ". The circuit and board tools (the \"engineering\" worker) aren't running: check Docker Desktop on the design computer" : ""}
          {uncovered.includes("sourcing") ? ". No parts service is connected: add the DigiKey or Mouser keys on the design computer" : ""}.
          These steps wait and start by themselves as soon as it is back.
        </p>
      )}
      {noWorker && <p className="banner banner-warn">Nothing has started yet: the design computer hasn&apos;t picked up this run. Check that Docker Desktop is running on it; the run starts by itself when it connects.</p>}

      <div className="grid2">
        <div className="card">
          <h3>How this run works</h3>
          <dl className="facts small">
            <dt>Your OK</dt><dd>{({ guided: "asked for every result", professional: "asked only for important results", autonomous: "not asked; it runs on its own within the limits" } as Record<string, string>)[run.mode] ?? run.mode}</dd>
            <dt>Steps allowed</dt><dd>{(run.allowed_risk_levels as string[]).map((r) => risk(r)).join(", ")}</dd>
            <dt>Tries</dt><dd>up to {run.max_retries_per_task} more if a step doesn&apos;t finish</dd>
            <dt>Covers</dt><dd>{run.authorized_task_ids ? `${(run.authorized_task_ids as string[]).length} chosen steps` : "every step of the plan"}</dd>
            {(run.stop_conditions as { stop_on_failure?: boolean })?.stop_on_failure && <><dt>Stops</dt><dd>at the first step that can&apos;t finish</dd></>}
            <dt>Started</dt><dd>{run.started_at ? new Date(run.started_at).toLocaleString() : "—"}</dd>
            {run.finished_at && <><dt>Finished</dt><dd>{new Date(run.finished_at).toLocaleString()}</dd></>}
          </dl>
        </div>
        <div className="card">
          <h3>Spending</h3>
          <Meter label="AI" used={aiUsd} max={Number(run.max_ai_spend_usd)} />
          <Meter label="Computer time" used={computeUsd} max={Number(run.max_compute_spend_usd)} />
          {canControl && active && (
            <div className="row" style={{ marginTop: 12 }}>
              {run.status === "running" && <form action={controlRun.bind(null, projectId, runId, "pause")}><SubmitButton variant="secondary">Pause</SubmitButton></form>}
              {run.status === "paused" && <form action={controlRun.bind(null, projectId, runId, "resume")}><SubmitButton>Resume</SubmitButton></form>}
              <form action={controlRun.bind(null, projectId, runId, "cancel")}><SubmitButton variant="danger">Cancel this run</SubmitButton></form>
            </div>
          )}
        </div>
      </div>

      {waiting.length > 0 && (
        <section id="approvals">
          <h2>Waiting for your approval</h2>
          {waiting.map((t) => {
            const appr = pendingApproval.get(t.id);
            return (
              <div key={t.id} className="card approval" data-task={t.key}>
                <div className="row spread"><h3>{t.title}</h3><span className="pill pill-awaiting_approval">{stepState("awaiting_approval")}</span></div>
                <PlainSummary text={t.plain_summary} />
                {appr && <p className="small">{appr.reason}</p>}
                {(() => {
                  const render = outputsOf(t.id).find((v) => /\/(render-3d|panel-render|base-top-svg)$/.test(artifactName(v)));
                  const project = outputsOf(t.id).find((v) => /\/(kicad-project|fab-package|fit-report)$/.test(artifactName(v)));
                  if (render && urlOf.get(render.storage_path)) {
                    return <Link href={`/projects/${projectId}/artifacts/${(project ?? render).id}`}>
                      <img className="render thumb" src={urlOf.get(render.storage_path)} alt="Board render" /></Link>;
                  }
                  const svg = outputsOf(t.id).find((v) => artifactName(v).endsWith("/schematic-svg"));
                  const href = svg && urlOf.get(svg.storage_path);
                  return href ? <Link href={`/projects/${projectId}/artifacts/${svg.id}`}><img className="schematic thumb" src={href} alt="Schematic preview" /></Link> : null;
                })()}
                <ul className="small">{outputsOf(t.id).map((v) => (
                  <li key={v.id}>
                    <Link href={`/projects/${projectId}/artifacts/${v.id}`}>{artifactName(v)} v{v.version}</Link>
                    {urlOf.get(v.storage_path) && <> · <a href={urlOf.get(v.storage_path) ?? undefined}>download</a></>}
                    {v.summary && <span className="muted"> — {v.summary}</span>}
                  </li>
                ))}</ul>
                {canDecide && (() => {
                  const next = (depRows ?? []).filter((d) => d.depends_on_task_id === t.id).map((d) => (tasks ?? []).find((x) => x.id === d.task_id)?.title).filter(Boolean);
                  return (
                  <form className="stack" action={decideTask.bind(null, projectId, runId, t.id, true)}>
                    <ul className="small decide-effects" data-testid="decide-effects">
                      <li><strong>Approve:</strong> this result is kept as final{next.length ? ` and ${next.length === 1 ? "the next step" : `the ${next.length} steps`} that build on it can start (${next.join(", ")})` : ""}.</li>
                      <li><strong>Send back:</strong> the step is done again with your note in mind; this takes another try and a little more AI use, and nothing that builds on it starts until then.</li>
                    </ul>
                    <label>Your note<textarea name="note" rows={2} placeholder="Needed if you send it back: what should change?" /></label>
                    <div className="row">
                      <SubmitButton pendingText="Approving…">Approve</SubmitButton>
                      <SubmitButton variant="danger" formAction={decideTask.bind(null, projectId, runId, t.id, false)} pendingText="Sending back…">Send back with a note</SubmitButton>
                    </div>
                  </form>
                  );
                })()}
              </div>
            );
          })}
        </section>
      )}

      <SectionTabs id="run" sections={[
        ...(report ? [{ key: "report", label: "Summary", content: (
        <section className="report" data-testid="run-report">
          <h2>What this run did</h2>
          <div className="card">
            <p><strong>{report.headline}</strong></p>
            {report.stop_reason && <p className="small muted">{report.stop_reason}</p>}
            {report.next_steps.length > 0 && <><h3>What to do next</h3><ul>{report.next_steps.map((s, i) => <li key={i}>{s}</li>)}</ul></>}
            {report.outputs.length > 0 && <><h3>What it made</h3><ul>{report.outputs.map((o) => (
              <li key={o.version_id}>
                <Link href={`/projects/${projectId}/artifacts/${o.version_id}`}>{fileName(o.artifact)}</Link> <span className="muted small">from {titleOfKey.get(o.task_key) ?? o.task_key}{o.version > 1 ? `, version ${o.version}` : ""}</span>
                <span className={`pill pill-${o.status === "committed" ? "complete" : "awaiting_approval"}`}>{o.status === "committed" ? "accepted" : "waiting for your OK"}</span>
                {urlOf.get(o.storage_path) && <> · <a href={urlOf.get(o.storage_path) ?? undefined}>download</a></>}
              </li>
            ))}</ul></>}
            {report.checks.length > 0 && <><h3>VX Design&apos;s checks</h3><ul className="small">{report.checks.map((c, i) => (
              <li key={i}><span className={`pill pill-check-${c.result}`}>{result(c.result)}</span> <strong>{titleOfKey.get(c.task_key) ?? c.task_key}:</strong> {c.summary} <span className="muted">({EVIDENCE[c.evidence_category] ?? c.evidence_category})</span></li>
            ))}</ul></>}
            {report.recoveries.length > 0 && <><h3>Interrupted, then carried on</h3><ul className="small">{report.recoveries.map((r) => (
              <li key={r.execution_id}>{titleOfKey.get(r.task_key) ?? r.task_key}: the computer stopped partway (for example a restart or an update) and another try carried on where it left off.</li>
            ))}</ul></>}
            <p className="small muted">Spending: AI ${report.costs.ai_usd.toFixed(2)} of ${report.costs.max_ai_usd} · computer time ${report.costs.compute_usd.toFixed(2)} of ${report.costs.max_compute_usd} · written {new Date(report.generated_at).toLocaleString()}</p>
          </div>
        </section>
              ) }] : []),
        { key: "tasks", label: "Steps", badge: (tasks ?? []).length, content: (<>
      <section>
        <h2>Tasks</h2>
        <table className="run-tasks">
          <thead><tr><th>Task</th><th>Status</th><th>Attempts</th><th>Now</th></tr></thead>
          <tbody>
            {(tasks ?? []).map((t) => {
              const exec = liveExecs.find((e) => e.task_id === t.id);
              return (
                <tr key={t.id} id={`task-${t.key}`} data-task={t.key} className={inScope(t) ? "" : "out-of-scope"}>
                  <td>{t.title}<div className="muted small">{work(t.discipline)} · {risk(t.risk_level)}{!inScope(t) && " · not part of this run"} · <span className="mono" title="Step code">{t.key}</span></div></td>
                  <td><span className={`pill pill-${t.status}`}>{stepState(t.status)}</span></td>
                  <td>{t.attempts}</td>
                  <td className="small">
                    {exec ? <>{exec.worker_id}: {lastLog.get(exec.id) ?? "starting"}</> : t.blocker_reason ? <span className="warn-text">{t.blocker_reason}</span> : null}
                    {(() => {
                      const done = outputsOf(t.id).filter((v) => v.status === "committed");
                      const main = done.find((v) => /\/(kicad-project|brief)$/.test(artifactName(v))) ?? done[0];
                      return main ? (
                        <div><Link href={`/projects/${projectId}/artifacts/${main.id}`}>{artifactName(main)} v{main.version}</Link>{" "}
                          <span className="pill pill-complete">committed</span>
                          {done.length > 1 && <span className="muted"> +{done.length - 1} more</span>}</div>
                      ) : null;
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

        </>) },
        { key: "activity", label: "Activity", content: (<>
      <section>
        <h2>Activity</h2>
        {!(execs ?? []).length && <p className="muted">No work has started yet.</p>}
        {[...(execs ?? [])].reverse().map((e) => (
          <details key={e.id} className="card exec" open={e.status === "running"}>
            <summary>
              {titleOf.get(e.task_id) ?? keyOf.get(e.task_id)} <span className="muted small">· try {e.attempt}{e.resumed_from_id && " (carried on where it left off)"}</span>
              <span className={`pill pill-exec-${e.status}`}>{EXEC_STATE[e.status] ?? e.status}</span>
              <span className="muted small"> {new Date(e.started_at ?? e.heartbeat_at).toLocaleTimeString()}</span>
            </summary>
            {e.error && <p className="small warn-text">{e.error}</p>}
            {e.summary && <p className="small">{e.summary}</p>}
            <ol className="log mono">
              {(logs ?? []).filter((l) => l.execution_id === e.id).reverse().map((l) => (
                <li key={l.id} className={`log-${l.level}`}>{new Date(l.created_at).toLocaleTimeString()} {l.message}</li>
              ))}
            </ol>
          </details>
        ))}
      </section>
        </>) },
      ]} />
      </div>
      <RunsSide projectId={projectId} currentRunId={runId}
        runs={(projectRuns ?? []).map((r) => ({ id: r.id, name: label(r), status: r.status, stop_reason: r.stop_reason, spent: r.id === runId ? aiUsd + computeUsd : null, created_at: r.created_at, plan_version: (r.plans as unknown as { version: number } | null)?.version ?? null }))}
        tasks={(tasks ?? []).map((t) => ({ id: t.id, title: t.title, status: t.status, deferred_at: t.deferred_at, skipped_at: t.skipped_at, blocker_reason: t.blocker_reason }))}
        live={(liveAll ?? []).map((e) => ({ task_id: e.task_id, run_id: e.run_id, title: (e.tasks as unknown as { title: string } | null)?.title ?? "A step" }))} />
    </main>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (used / max) * 100) : used > 0 ? 100 : 0;
  return (
    <div className="meter small">
      <div className="row spread"><span>{label}</span><span>${used.toFixed(2)} of ${max.toFixed(2)}</span></div>
      <div className="meter-track"><div className={`meter-fill${pct >= 100 ? " over" : ""}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
