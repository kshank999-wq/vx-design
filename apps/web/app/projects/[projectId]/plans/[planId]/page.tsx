import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { PlanChangeCard, type ChangeData } from "@/components/PlanChangeCard";
import { ReadMore } from "@/components/ReadMore";
import { risk, runState, stepState, work } from "@/lib/words";
import { proposalStates } from "@/lib/plan-proposals";
import { reviewPlanImpact } from "@/lib/plan-impact";
import { STAGE_NAME, STAGES, type Stage } from "@/lib/stages";
import { notFound } from "next/navigation";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { PlanChangesNotice } from "@/components/PlanChangesNotice";
import { costHistory, estimate } from "@/lib/cost-estimate";
import { activePlanRequest, PlanRequestStatus } from "@/components/PlanRequestStatus";
import { planChanges } from "@/lib/plan-inputs";
import { createPlan } from "../../actions";
import { approvePlanNow, discardPlan, authorizeRun, decidePlan, redoTask, revisePlan, submitPlan, updateTask } from "./actions";

interface AcceptanceTest { id: string; description: string; method: string; validationKind?: string }
interface Generator { model?: string; offline?: boolean; prompt_version?: string; attempts?: number; adjustments?: string[];
  revision?: { from_version: number; changed: string[]; added: string[]; removed: { key: string; reason: string }[]; new_requirements: number } }
interface Req { id: string; ref_code: string; text: string; source_section: string | null; source_excerpt: string | null; status: string }

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft: not in use yet", awaiting_approval: "Waiting for approval", approved: "In use", superseded: "Replaced by a newer version",
};

export default async function PlanPage({ params, searchParams }: {
  params: Promise<{ projectId: string; planId: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { projectId, planId } = await params;
  const { error, notice } = await searchParams;
  const { supabase, userId } = await requireUser();

  const [{ data: plan }, { data: tasks }, { data: reqs }, { data: approvals }, { data: me }, { data: runs }] = await Promise.all([
    supabase.from("plans").select("*, projects(name)").eq("id", planId).eq("project_id", projectId).maybeSingle(),
    supabase.from("tasks").select("id, key, title, discipline, stage, description, risk_level, status, required_tools, acceptance_tests, approval_policy, estimated_hours, basis, board, reused_from_task_id, created_at, task_dependencies!task_dependencies_task_id_fkey(depends_on_task_id), task_requirements(requirement_id)")
      .eq("plan_id", planId).order("position"),
    supabase.from("requirements").select("id, ref_code, text, source_section, source_excerpt, status").eq("project_id", projectId).order("ref_code"),
    supabase.from("approvals").select("id, status, reason, response_note, requested_at, responded_at").eq("plan_id", planId).order("requested_at"),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("runs").select("id, name, status, mode, created_at, stop_reason").eq("plan_id", planId).order("created_at", { ascending: false }),
  ]);
  if (!plan) notFound();

  const role = me?.role ?? "viewer";
  const canEdit = plan.status === "draft" && (role === "owner" || role === "engineer");
  const canDecide = plan.status === "awaiting_approval" && (role === "owner" || role === "reviewer");
  const canRevise = plan.status !== "draft" && (role === "owner" || role === "engineer");
  const gen = (plan.generator ?? {}) as Generator;
  // On the newest plan: what has been added since it was made, and a button to regenerate it.
  const changes = role === "owner" || role === "engineer" ? await planChanges(supabase, projectId) : null;
  const isLatest = changes?.version === plan.version;
  const building = isLatest ? await activePlanRequest(supabase, projectId) : null;
  const history = isLatest && changes?.items.length ? await costHistory(supabase, projectId) : null;
  const planCost = history ? { update: estimate(history, "planUpdate"), fresh: estimate(history, "planFull", { scale: Math.max(0.15, (reqs ?? []).filter((r) => r.status !== "rejected").length / 714) }) } : undefined;
  const rev = gen.revision;
  const keyOf = new Map((tasks ?? []).map((t) => [t.id, t.key]));
  const titleOfKey = new Map((tasks ?? []).map((t) => [t.key, t.title]));
  // Where reused tasks came from ("v3, task sch").
  const reusedIds = [...new Set((tasks ?? []).map((t) => t.reused_from_task_id).filter((x): x is string => !!x))];
  const { data: sources } = reusedIds.length ? await supabase.from("tasks").select("id, key, plans(version)").in("id", reusedIds) : { data: [] };
  const reusedFrom = new Map((sources ?? []).map((x) => [x.id, `v${(x.plans as unknown as { version: number }).version} (${x.key})`]));
  const canRedo = plan.status === "approved" && (role === "owner" || role === "engineer");
  const reusedCount = reusedIds.length ? (tasks ?? []).filter((t) => t.reused_from_task_id).length : 0;
  const reqById = new Map((reqs ?? []).map((r) => [r.id, r as Req]));
  const deferred = (plan.deferred ?? []) as { ref: string; reason: string }[];
  const covered = new Set((tasks ?? []).flatMap((t) => (t.task_requirements as { requirement_id: string }[]).map((x) => x.requirement_id)));
  const uncovered = (reqs ?? []).filter((r) => r.status !== "rejected" && !covered.has(r.id) && !deferred.some((d) => d.ref === r.ref_code));
  const hours = (tasks ?? []).reduce((s, t) => s + Number(t.estimated_hours ?? 0), 0);
  const gates = (tasks ?? []).filter((t) => (t.approval_policy as { required?: boolean })?.required).length;
  const activeRun = (runs ?? []).find((r) => ["pending", "running", "paused"].includes(r.status));
  const canRun = plan.status === "approved" && !activeRun && (role === "owner" || role === "engineer");
  const riskInPlan = new Set((tasks ?? []).map((t) => t.risk_level));
  const inputs = (plan.inputs ?? []) as { id: string; kind: string; label: string }[];
  const modeOf = (t: { basis: unknown }) => (t.basis as { mode?: string } | null)?.mode;
  const reuses = (tasks ?? []).filter((t) => modeOf(t) === "reuse" || modeOf(t) === "adapt").length;
  const replaces = (tasks ?? []).filter((t) => modeOf(t) === "replace").length;
  // What approving this plan means, against the approved baseline: shown above Submit and Approve.
  const { data: baseline } = canEdit || canDecide
    ? await supabase.from("plans").select("id, version").eq("project_id", projectId).eq("status", "approved").neq("id", planId)
        .order("version", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  // Removed, changed, new, and which steps are redone (the design agent reviews the ones that build on a change).
  const { impact, error: impactError } = baseline && ["draft", "awaiting_approval"].includes(plan.status)
    ? await reviewPlanImpact(supabase, projectId, planId) : { impact: null, error: null };
  // What those steps cost the last time they were done, at the customer's price.
  let redoPrice: number | null = null;
  if (impact?.redoOrder.length && baseline) {
    const keys = impact.redoOrder.map((r) => r.key);
    const [{ data: prev }, { data: rate }] = await Promise.all([
      supabase.from("tasks").select("id").eq("plan_id", baseline.id).in("key", keys),
      supabase.rpc("project_billing_rate", { p_project: projectId }),
    ]);
    const ids = (prev ?? []).map((t) => t.id);
    const { data: costs } = ids.length ? await supabase.from("cost_events").select("cost_usd").in("task_id", ids).eq("kind", "ai_tokens") : { data: [] };
    redoPrice = (costs ?? []).reduce((n, c) => n + Number(c.cost_usd ?? 0), 0) * (Number(rate ?? 1) || 1);
  }
  // A draft made before the plan now in use was approved: approving it would undo that approval's changes.
  const { data: inUse } = ["draft", "awaiting_approval"].includes(plan.status)
    ? await supabase.from("plans").select("id, version, approved_at").eq("project_id", projectId).eq("status", "approved").maybeSingle()
    : { data: null };
  const outdated = !!inUse?.approved_at && new Date(inUse.approved_at) > new Date(plan.created_at);
  // The owner decides in one step ("Approve this plan"); an engineer sends it to the owner. The AI never approves.
  const canApproveNow = role === "owner" && ["draft", "awaiting_approval"].includes(plan.status) && !outdated;
  // What the agent found when it compared this plan with the concepts and mock-ups, if it did.
  const { data: conceptCheck } = canApproveNow || canEdit
    ? await supabase.from("project_messages").select("id, body, data").eq("project_id", projectId).eq("data->>concept_check_plan", planId).order("id", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const checkProposals = conceptCheck ? await proposalStates(supabase, projectId, [{ id: conceptCheck.id as number, author_kind: "assistant", data: conceptCheck.data }]) : {};

  // Tasks grouped by product stage, in plan order within each stage (S0 first).
  const groups = STAGES.map((stage) => {
    const ts = (tasks ?? []).map((t, i) => ({ t, i })).filter(({ t }) => t.stage === stage);
    return { stage, tasks: ts, hours: Math.round(ts.reduce((n, { t }) => n + (Number(t.estimated_hours) || 0), 0) * 10) / 10,
             gates: ts.filter(({ t }) => (t.approval_policy as { required?: boolean } | null)?.required).length,
             risky: ts.filter(({ t }) => t.risk_level === "high" || t.risk_level === "critical").length,
             done: ts.filter(({ t }) => t.status === "complete").length };
  }).filter((g) => g.tasks.length);

  return (
    <main>
      <p className="crumbs"><Link href="/projects">Projects</Link> / <Link href={`/projects/${projectId}`}>{(plan.projects as { name: string }).name}</Link> /</p>
      <div className="row spread">
        <h1>Plan v{plan.version}</h1>
        {canApproveNow && <a className="btn btn-go" href="#approve-now" data-testid="approve-jump">✓ Approve this plan</a>}
        <span className={`pill pill-${plan.status} big`}>{STATUS_LABEL[plan.status] ?? plan.status}</span>
      </div>
      <Banner error={error} notice={notice} />
      {inUse && plan.status !== "approved" && (
        <div className={`banner ${outdated ? "banner-error" : "banner-warn"}`} data-testid="plan-in-use">
          {outdated
            ? <><strong>Out of date: do not approve this draft.</strong> It was made before <Link href={`/projects/${projectId}/plans/${inUse.id}`}>plan v{inUse.version}</Link> was approved, so approving it would undo v{inUse.version}'s changes. The work runs on v{inUse.version}.</>
            : <>The plan in use is <Link href={`/projects/${projectId}/plans/${inUse.id}`}>v{inUse.version}</Link>. This v{plan.version} is a proposed change to it: nothing changes until it is approved.</>}
          {(canEdit || canDecide) && outdated && <form action={discardPlan.bind(null, projectId, planId)} style={{ display: "inline", marginLeft: 12 }}><SubmitButton variant="secondary" pendingText="Archiving…">Archive this draft</SubmitButton></form>}
        </div>
      )}
      {gen.offline && <p className="banner banner-warn">Generated by the offline heuristic, not by AI. Set ANTHROPIC_API_KEY for real planning.</p>}
      {plan.summary && (plan.revised_from_id
        ? <details className="small"><summary>How this plan came about (its history)</summary><p>{plan.summary}</p></details>
        : <p>{plan.summary}</p>)}
      <p className="muted small">
        {tasks?.length ?? 0} steps · {hours ? `about ${Math.round(hours)} hours of design work` : "no time estimate"} · {gates} of them ask for your OK when they finish ·
        <span title={`${gen.model ?? "unknown model"}, ${gen.prompt_version ?? ""}, ${gen.attempts ?? 1} attempt(s)`}> made by the design agent</span>
        {plan.revised_from_id && <> · revised from an earlier version</>}
      </p>
      {inputs.length > 0 && (
        <p className="small" data-testid="built-from">Built on {inputs.filter((x) => x.kind !== "register_item").map((x) => <span key={x.id}><strong>{x.id}</strong> {x.label}; </span>)}
          {inputs.some((x) => x.kind === "register_item") && <>the earlier-work register ({inputs.filter((x) => x.kind === "register_item").length} item(s), PR-1 onwards); </>}
          {reuses} task(s) reuse or adapt earlier work{replaces ? `, ${replaces} replace it` : ""}. <Link href={`/projects/${projectId}/inputs`}>Project inputs</Link></p>
      )}

      {isLatest && <PlanRequestStatus supabase={supabase} projectId={projectId} />}
      {isLatest && <PlanChangesNotice cost={planCost} changes={changes} canEdit building={!!building} action={createPlan.bind(null, projectId, "project", "revise")} fresh={createPlan.bind(null, projectId, "project", "fresh")} />}
      {rev && rev.from_version >= plan.version - 1 && (
        <p className="card small" data-testid="revision">Updated from <strong>plan v{rev.from_version}</strong> with what changed, not planned again:{" "}
          {rev.changed.length ? <>changed {rev.changed.join(", ")}; </> : null}{rev.added.length ? <>added {rev.added.join(", ")}; </> : null}
          {rev.removed.length ? <>removed {rev.removed.map((r) => `${r.key} (${r.reason})`).join(", ")}; </> : null}
          {rev.new_requirements} new or changed requirement(s); every other task kept as it was.</p>
      )}
      {conceptCheck && !outdated && ["draft", "awaiting_approval"].includes(plan.status) && (
        <section className="card concept-check" id="concept-check" data-testid="concept-check">
          <h2>Checked against your concepts and mock-ups</h2>
          <ReadMore text={conceptCheck.body as string} lines={4} />
          <PlanChangeCard projectId={projectId} messageId={conceptCheck.id as number} data={conceptCheck.data as ChangeData} state={checkProposals[String(conceptCheck.id)]} canDraft={canEdit || canApproveNow} />
          {canApproveNow && <form action={approvePlanNow.bind(null, projectId, planId, false)}><input type="hidden" name="anyway" value="1" />
            <SubmitButton variant="secondary" pendingText="Approving…">Approve anyway, as it is</SubmitButton></form>}
          <p className="small muted">"Yes, update the plan" makes one new version with the fixes; that version is not checked again, so you approve it directly.</p>
        </section>
      )}
      {(canEdit || canDecide || canApproveNow) && !outdated && (
        <section className="card approval-summary" id="approve-now" data-testid="approval-summary">
          <h2>What changes if you approve <HelpTip topic="approving-a-plan" /></h2>
          {impact && baseline ? <>
            {impact.review?.summary && <p data-testid="impact-summary">{impact.review.summary}</p>}
            <p>Compared with <strong>plan v{baseline.version}</strong>, the plan the work runs on now:</p>
            <ul className="impact-counts" data-testid="impact-counts">
              <li><strong>{impact.removed.length}</strong> taken out</li>
              <li><strong>{impact.changed.length}</strong> changed</li>
              <li><strong>{impact.added.length}</strong> new</li>
              <li><strong>{impact.redoOrder.length}</strong> to do (again)</li>
              <li><strong>{impact.unchanged + impact.kept.length}</strong> already done and kept</li>
            </ul>
            {impact.removed.length > 0 && <><h3>Taken out</h3><ul className="list">{impact.removed.map((c) => <li key={c.key}>{c.title}</li>)}</ul></>}
            {impact.changed.length > 0 && <><h3>Changed</h3><ul className="list">{impact.changed.map((c) => (
              <li key={c.key}><strong>{c.title}</strong>{c.was !== c.title && <span className="small muted"> (was: {c.was})</span>}
                {c.brief && <div className="small"><ReadMore text={`Now: ${c.brief}`} lines={2} /></div>}</li>))}</ul></>}
            {impact.added.length > 0 && <><h3>New</h3><ul className="list">{impact.added.map((c) => <li key={c.key}><strong>{c.title}</strong></li>)}</ul></>}
            {impact.redoOrder.length > 0 && <><h3>Then the work continues in this order</h3>
              <ol className="list" data-testid="redo-order">{impact.redoOrder.map((c) => <li key={c.key}><strong>{c.title}</strong> <span className="small muted">· {c.reason}</span></li>)}</ol></>}
            {impact.kept.length > 0 && <><h3>Already done and still valid</h3>
              <p className="small muted">These build on a changed step, but the design agent found the change does not affect them, so their finished work is kept. Tick any you want redone anyway.</p>
              <ul className="list" data-testid="kept-steps">{impact.kept.map((c) => (
                <li key={c.key}><label className="inline"><input type="checkbox" name="redo" value={c.key} form="approve-form" /> <strong>{c.title}</strong></label>
                  <div className="small muted">{c.why}</div></li>))}</ul></>}
            {redoPrice != null && redoPrice > 0 && <p className="small" data-testid="redo-price">Estimated AI cost of the steps to do: about <strong>${redoPrice.toFixed(2)}</strong>, from what they cost last time.</p>}
            {impactError && <p className="small warn-text">{impactError}</p>}
          </> : <p>{tasks?.length ?? 0} steps, {hours ? `about ${Math.round(hours)} hours of work` : "no time estimate"}, {gates} of them need your approval when they finish.</p>}
          <p className="small muted">{canApproveNow
            ? "You approve plans; the design agent never does. Approving makes this the plan the work runs on (the run on the old plan stops). \"Approve and start the run\" also starts the work right away with your last run's budget and settings."
            : canEdit ? "Submit sends it to the project owner, who approves it." : "Approve makes this the plan runs work from. Then start a run from this page."}</p>
          {canApproveNow && (
            <div className="row tight wrap approve-row" data-testid="approve-now">
              <form id="approve-form" action={approvePlanNow.bind(null, projectId, planId, true)}><SubmitButton variant="go" pendingText="Approving and starting…">✓ Approve and start the run</SubmitButton>{" "}
                <SubmitButton variant="secondary" formAction={approvePlanNow.bind(null, projectId, planId, false)} pendingText="Approving…">Approve only</SubmitButton></form>
            </div>
          )}
        </section>
      )}
      <div className="card row spread">
        <span className="small">
          {plan.status === "draft" && (canApproveNow ? "Draft: check what changes above, then approve it." : "Draft: change the steps if needed, then send the plan to the owner to approve.")}
          {plan.status === "awaiting_approval" && "Waiting for the owner: they approve it or send it back with notes. It can't be changed meanwhile."}
          {plan.status === "approved" && "In use: this is the plan the work follows. To change it, make a new version."}
          {plan.status === "approved" && reusedCount > 0 && <span data-testid="reused-count"> {reusedCount} step{reusedCount === 1 ? " was" : "s were"} already done in an earlier version and {reusedCount === 1 ? "is" : "are"} not done again.</span>}
          {plan.status === "superseded" && "Replaced by a newer version, kept here for reference."}
        </span>
        <div className="row">
          {canEdit && !outdated && !canApproveNow && <form action={submitPlan.bind(null, projectId, planId)}><SubmitButton disabled={uncovered.length > 0}>Submit to the owner for approval</SubmitButton></form>}
          {canApproveNow && <a className="btn" href="#approve-now">Approve this plan ↑</a>}
          {canRevise && <form action={revisePlan.bind(null, projectId, planId)}><SubmitButton variant="secondary">Make a new version to change it</SubmitButton></form>}
        </div>
      </div>

      {plan.status === "approved" && (
        <section>
          <h2>Work on this plan</h2>
          {(runs ?? []).length > 0 && (
            <ul className="list">{runs!.map((r) => (
              <li key={r.id}>
                <Link href={`/projects/${projectId}/runs/${r.id}`}><strong>{r.name || "Run"}</strong></Link>
                <span className={`pill pill-${r.status}`}>{runState(r.status)}</span>
                <span className="muted small"> {({ guided: "asks about every result", professional: "asks about important results", autonomous: "works on its own" } as Record<string, string>)[r.mode] ?? r.mode} · {new Date(r.created_at).toLocaleString()}{r.stop_reason ? ` · ${r.stop_reason}` : ""}</span>
              </li>
            ))}</ul>
          )}
          {activeRun && <p className="small muted">This plan has an active run; pause, resume or cancel it from its page.</p>}
          {canRun && (
            <form className="card stack" id="start-run" action={authorizeRun.bind(null, projectId, planId)}>
              <h3>Start the work</h3>
              <p className="small muted">The design computer works through the steps in order, within these limits. You can close the browser: the summary is here when it finishes.</p>
              <div className="row">
                <label>Name<input name="name" placeholder="e.g. Overnight 1" /></label>
                <label>How often to ask you
                  <select name="mode" defaultValue={plan.supervision_mode ?? "guided"}>
                    <option value="guided">Ask me about every result</option>
                    <option value="professional">Ask me only about important results</option>
                    <option value="autonomous">Don&apos;t ask: work on its own within the limits</option>
                  </select>
                </label>
              </div>
              <div className="row">
                <label>AI limit ($)<input name="max_ai_spend_usd" type="number" min="0" step="0.01" defaultValue="5" required /></label>
                <label>Computer time limit ($)<input name="max_compute_spend_usd" type="number" min="0" step="0.01" defaultValue="1" required /></label>
                <label>Extra tries per step<input name="max_retries_per_task" type="number" min="0" max="5" defaultValue="2" required /></label>
              </div>
              <fieldset className="row">
                <legend>Steps this run may do</legend>
                {["low", "medium", "high", "critical"].map((r) => (
                  <label key={r} className="inline"><input type="checkbox" name="risk" value={r}
                    defaultChecked={r === "low" || r === "medium" || (r === "high" && riskInPlan.has("high"))}
                    disabled={r === "critical" && role !== "owner"} /> {risk(r)}</label>
                ))}
              </fieldset>
              <label className="inline" data-testid="auto-approve-option"><input type="checkbox" name="auto_approve" /> <span><strong>Run straight through (overnight)</strong>: accept every result that passes
                VX Design&apos;s checks without stopping to ask you. Only a failed check stops a step; the rest carries on. Every automatic OK is recorded.</span></label>
              <label className="inline"><input type="checkbox" name="stop_on_failure" /> Stop at the first step that can&apos;t finish</label>
              <div><SubmitButton pendingText="Starting…">Start the work</SubmitButton></div>
            </form>
          )}
        </section>
      )}

      {canDecide && !outdated && !canApproveNow && (
        <form className="card stack" action={decidePlan.bind(null, projectId, planId, true)}>
          <label>Your notes<textarea name="note" rows={2} placeholder="Needed when you send it back" /></label>
          <div className="row">
            <SubmitButton pendingText="Approving…">Approve this plan</SubmitButton>
            <SubmitButton variant="danger" formAction={decidePlan.bind(null, projectId, planId, false)} pendingText="Returning…">Send it back with notes</SubmitButton>
          </div>
        </form>
      )}

      {uncovered.length > 0 && (
        <div className="banner banner-error">
          These requirements have no step yet: {uncovered.map((r) => r.ref_code).join(", ")}. Add a step for them (ask the design agent), or mark them as not needed on the Requirements page.
        </div>
      )}

      <section>
        <h2>The steps, stage by stage</h2>
        <nav className="stage-index" aria-label="Stages in this plan" data-testid="stage-index">
          {groups.map((g) => (
            <a key={g.stage} href={`#stage-${g.stage}`} className="stage-chip"><span className="stage-code">{g.stage}</span>
              <span>{STAGE_NAME[g.stage as Stage]}<small>{g.tasks.length} step{g.tasks.length === 1 ? "" : "s"}{g.done ? ` · ${g.done} done` : ""}</small></span></a>
          ))}
        </nav>
        {groups.map((g) => (
          <details key={g.stage} id={`stage-${g.stage}`} className="stage-group" open data-stage={g.stage}>
            <summary>
              <span className="stage-code">{g.stage}</span>
              <strong>{STAGE_NAME[g.stage as Stage]}</strong>
              <span className="muted small">{g.tasks.length} step{g.tasks.length === 1 ? "" : "s"} · about {Math.round(g.hours)} h{g.gates ? ` · ${g.gates} ask for your OK` : ""}{g.risky ? ` · ${g.risky} high risk` : ""}</span>
              {plan.status === "approved" && <span className="stage-progress" title={`${g.done} of ${g.tasks.length} done`}><span style={{ width: `${Math.round((100 * g.done) / g.tasks.length)}%` }} /></span>}
            </summary>
            <ol className="tasks">
              {g.tasks.map(({ t, i }) => {
            const deps = (t.task_dependencies as { depends_on_task_id: string }[]).map((d) => keyOf.get(d.depends_on_task_id)).filter(Boolean);
            const treqs = (t.task_requirements as { requirement_id: string }[]).map((x) => reqById.get(x.requirement_id)).filter(Boolean) as Req[];
            const policy = (t.approval_policy ?? {}) as { required?: boolean; reason?: string | null };
            return (
              <li key={t.id} id={`task-${t.id}`} className="task card" data-key={t.key} data-after={deps.join(",")}>
                <div className="row spread">
                  <h3><span className="muted">{i + 1}.</span> {t.title}</h3>
                  <div className="row tight">
                    <span className="pill">{work(t.discipline)}</span>
                    {t.board && <span className="pill" data-testid="task-board" title="The circuit board this step works on; its steps build on each other">board: {t.board}</span>}
                    <span className={`pill risk-${t.risk_level}`}>{risk(t.risk_level)}</span>
                    {policy.required && <span className="pill pill-gate" title={policy.reason ?? ""}>asks for your OK</span>}
                    {plan.status === "approved" && <span className={`pill pill-${t.status}`}>{stepState(t.status)}</span>}
                  </div>
                </div>
                {t.reused_from_task_id && (
                  <div className="row small" data-testid="reused">
                    <span className="pill pill-complete">already done</span>
                    <span className="muted">Unchanged since {reusedFrom.get(t.reused_from_task_id) ?? "an earlier version"}, so its finished work is kept and not done again.</span>
                    {canRedo && <form action={redoTask.bind(null, projectId, plan.id, t.id)}><button type="submit" className="secondary small">Do again</button></form>}
                  </div>
                )}
                {t.description && <ReadMore text={t.description} lines={3} />}
                {["components", "architecture", "power"].includes(t.discipline) && /\b(select(ion)?|choose|choice|module|som|radio|camera|display|battery|charger)\b/i.test(`${t.key} ${t.title}`) && (
                  <p className="small" data-testid="build-vs-buy-link"><Link href={`/projects/${projectId}/build-vs-buy?title=${encodeURIComponent(t.title)}`}>Buy it ready-made instead?</Link>
                    <span className="muted"> Compare ready-made modules before designing this.</span></p>
                )}
                {(() => {
                  const b = t.basis as { mode: string; sources: string[]; reason: string; concerns?: string[]; alternatives?: string[] } | null;
                  if (!b) return null;
                  const label = b.mode === "reuse" ? "uses earlier work" : b.mode === "adapt" ? "builds on earlier work" : b.mode === "replace" ? "replaces earlier work" : "new work";
                  const pill = b.mode === "new" ? "draft" : b.mode === "replace" ? "replace" : "complete";
                  return <div className="small" data-testid="basis" data-mode={b.mode}>
                    <p><span className={`pill pill-${pill}`}>{label}</span>
                      {b.sources.length > 0 && <> {b.sources.map((x) => { const inp = inputs.find((i) => i.id === x);
                        return <span key={x}><strong title={inp?.label}>{x}</strong>{(inp?.kind === "register_item" || inp?.kind === "part") && <span className="muted"> {inp.label}</span>}</span>; })
                        .flatMap((el, k) => (k ? [", ", el] : [el]))}</>} {b.reason}</p>
                    {!!b.concerns?.length && <p data-testid="basis-concerns"><strong>Concerns:</strong> {b.concerns.join("; ")}</p>}
                    {!!b.alternatives?.length && <p data-testid="basis-alternatives"><strong>Alternatives:</strong> {b.alternatives.join("; ")}</p>}
                  </div>;
                })()}
                <details className="small tech-details"><summary>Technical details</summary>
                <dl className="facts small">
                  <dt>Step code</dt><dd className="mono">{t.key} · stage {t.stage}</dd>
                  <dt>Comes after</dt><dd>{deps.length ? deps.map((k) => titleOfKey.get(k!) ?? k).join(", ") : <span className="muted">nothing: it can start first</span>}</dd>
                  <dt>Meets requirements</dt>
                  <dd>{treqs.length ? treqs.map((r) => (
                    <span key={r.id} className="chip mono" title={`${r.text}\n\n§ ${r.source_section ?? ""}: "${r.source_excerpt ?? ""}"`}>{r.ref_code}</span>
                  )) : <span className="muted">—</span>}</dd>
                  <dt>Done when</dt>
                  <dd><ul>{(t.acceptance_tests as AcceptanceTest[]).map((a) => (
                    <li key={a.id}>{a.description} <span className="muted">({a.validationKind ?? a.method.replace("_", " ")})</span></li>
                  ))}</ul></dd>
                  {t.required_tools?.length > 0 && <><dt>Tools</dt><dd className="mono">{t.required_tools.join(", ")}</dd></>}
                  {t.estimated_hours != null && <><dt>Time</dt><dd>about {t.estimated_hours} h of design work</dd></>}
                  {policy.required && policy.reason && <><dt>Why it asks for your OK</dt><dd>{policy.reason}</dd></>}
                </dl>
                </details>
                {canEdit && (
                  <details>
                    <summary>Edit this step</summary>
                    <form action={updateTask.bind(null, projectId, planId, t.id)} className="stack">
                      <label>Title<input name="title" defaultValue={t.title} required /></label>
                      <label>Description<textarea name="description" rows={3} defaultValue={t.description ?? ""} /></label>
                      <div className="row">
                        <label>Risk
                          <select name="risk_level" defaultValue={t.risk_level}>
                            {["low", "medium", "high", "critical"].map((r) => <option key={r} value={r}>{risk(r)}</option>)}
                          </select>
                        </label>
                        <label>Estimate (h)<input name="estimated_hours" type="number" min="0" step="0.5" defaultValue={t.estimated_hours ?? ""} /></label>
                        <label>Stage
                          <select name="stage" defaultValue={t.stage}>
                            {STAGES.map((s) => <option key={s} value={s}>{s} {STAGE_NAME[s]}</option>)}
                          </select>
                        </label>
                        <label className="inline"><input type="checkbox" name="approval_required" defaultChecked={policy.required} /> Approval gate</label>
                      </div>
                      <label>Approval reason<input name="approval_reason" defaultValue={policy.reason ?? ""} /></label>
                      <div><SubmitButton pendingText="Saving…">Save this step</SubmitButton></div>
                    </form>
                  </details>
                )}
              </li>
            );
              })}
            </ol>
          </details>
        ))}
      </section>

      {(deferred.length > 0 || (plan.assumptions as string[]).length > 0 || (gen.adjustments ?? []).length > 0) && (
        <section className="grid2">
          {deferred.length > 0 && (
            <div className="card"><h3>Requirements left for later</h3>
              <ul>{deferred.map((d) => <li key={d.ref}><span className="mono">{d.ref}</span> — {d.reason}</li>)}</ul></div>
          )}
          {(plan.assumptions as string[]).length > 0 && (
            <div className="card"><h3>What the plan assumes</h3><ul>{(plan.assumptions as string[]).map((a, i) => <li key={i}>{a}</li>)}</ul></div>
          )}
          {(gen.adjustments ?? []).length > 0 && (
            <div className="card" data-testid="adjustments"><h3>Adjusted automatically ({gen.adjustments!.length})</h3>
              <p className="small muted">Fixed in code instead of a paid repair round with the model, or set by policy. Check anything placed by rule and move it if another task fits better.</p>
              <ul>{gen.adjustments!.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
          )}
        </section>
      )}

      {(approvals ?? []).length > 0 && (
        <section>
          <h2>Decisions on this plan</h2>
          <ul className="list">{approvals!.map((a) => (
            <li key={a.id}><span className={`pill pill-${a.status}`}>{a.status}</span> {a.reason}
              {a.response_note && <span className="muted"> — “{a.response_note}”</span>}
              <span className="muted small"> {new Date(a.responded_at ?? a.requested_at).toLocaleString()}</span></li>
          ))}</ul>
        </section>
      )}
    </main>
  );
}
