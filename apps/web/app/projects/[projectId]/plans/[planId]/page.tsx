import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { PlanChangeCard, type ChangeData } from "@/components/PlanChangeCard";
import { ReadMore } from "@/components/ReadMore";
import { words } from "@/lib/words";
import { getLocale } from "@/lib/i18n";
import { dateTag, planWords } from "@/lib/plan-words";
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
import { PlanAddendum, type AddendumInfo } from "@/components/PlanAddendum";
import { planName } from "@/lib/plan-label";
import { planChanges } from "@/lib/plan-inputs";
import { createPlan } from "../../actions";
import { approvePlanNow, discardPlan, authorizeRun, decidePlan, redoTask, revisePlan, submitPlan, updateTask } from "./actions";

interface AcceptanceTest { id: string; description: string; method: string; validationKind?: string }
interface Generator { model?: string; offline?: boolean; prompt_version?: string; attempts?: number; adjustments?: string[];
  revision?: { from_version: number; changed: string[]; added: string[]; removed: { key: string; reason: string }[]; new_requirements: number } }
interface Req { id: string; ref_code: string; text: string; source_section: string | null; source_excerpt: string | null; status: string }


export default async function PlanPage({ params, searchParams }: {
  params: Promise<{ projectId: string; planId: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const locale = await getLocale();
  const { planState, risk, runState, stepState, work } = words(locale);
  const P = planWords(locale);
  const emph = (parts: string[], el: (x: string, i: number) => React.ReactNode) => parts.map((x, i) => (i % 2 ? el(x, i) : x));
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
      <p className="crumbs"><Link href="/projects">{P.projects}</Link> / <Link href={`/projects/${projectId}`}>{(plan.projects as { name: string }).name}</Link> /</p>
      <div className="row spread">
        <h1>{P.planV(planName(plan).slice(1))}</h1>
        {canApproveNow && <form action={approvePlanNow.bind(null, projectId, planId, true)} data-testid="approve-jump"><SubmitButton variant="go" pendingText={P.approvingStarting}>{P.approveThis}</SubmitButton></form>}
        <span className={`pill pill-${plan.status} big`}>{planState(plan.status)}</span>
      </div>
      <Banner error={error} notice={notice} />
      {inUse && plan.status !== "approved" && (
        <div className={`banner ${outdated ? "banner-error" : "banner-warn"}`} data-testid="plan-in-use">
          {outdated
            ? <><strong>{P.outOfDate}</strong> {emph(P.outOfDateText(inUse.version), (x, i) => <Link key={i} href={`/projects/${projectId}/plans/${inUse.id}`}>{x}</Link>)}</>
            : <>{emph(P.inUseIs(inUse.version, planName(plan).slice(1)), (x, i) => <Link key={i} href={`/projects/${projectId}/plans/${inUse.id}`}>{x}</Link>)}</>}
          {(canEdit || canDecide) && outdated && <form action={discardPlan.bind(null, projectId, planId)} style={{ display: "inline", marginLeft: 12 }}><SubmitButton variant="secondary" pendingText={P.archiving}>{P.archiveDraft}</SubmitButton></form>}
        </div>
      )}
      {gen.offline && <p className="banner banner-warn">{P.offline}</p>}
      {plan.summary && (plan.revised_from_id
        ? <details className="small"><summary>{P.history}</summary><p>{plan.summary}</p></details>
        : <p>{plan.summary}</p>)}
      <p className="muted small">
        {P.stepsLine(tasks?.length ?? 0, hours, gates)}
        <span title={`${gen.model ?? P.unknownModel}, ${gen.prompt_version ?? ""}, ${P.attempts(gen.attempts ?? 1)}`}>{P.madeBy}</span>
        {plan.revised_from_id && <>{P.revisedFrom}</>}
      </p>
      {(gen as { addendum?: AddendumInfo }).addendum && <PlanAddendum a={(gen as { addendum: AddendumInfo }).addendum} P={P} stepHref={(k) => `#key-${k}`} />}
      {inputs.length > 0 && (
        <p className="small" data-testid="built-from">{P.builtOn} {inputs.filter((x) => x.kind !== "register_item").map((x) => <span key={x.id}><strong>{x.id}</strong> {x.label}; </span>)}
          {inputs.some((x) => x.kind === "register_item") && <>{P.register(inputs.filter((x) => x.kind === "register_item").length)}</>}
          {P.reuses(reuses, replaces)}<Link href={`/projects/${projectId}/inputs`}>{P.projectInputs}</Link></p>
      )}

      {isLatest && <PlanRequestStatus supabase={supabase} projectId={projectId} from={`/projects/${projectId}/plans/${planId}`} />}
      {isLatest && <PlanChangesNotice cost={planCost} changes={changes} canEdit building={!!building} action={createPlan.bind(null, projectId, "project", "revise")} fresh={createPlan.bind(null, projectId, "project", "fresh")} />}
      {rev && rev.from_version >= plan.version - 1 && (
        <p className="card small" data-testid="revision">{P.updatedFrom} <strong>{P.planv(rev.from_version)}</strong> {P.notPlannedAgain}{" "}
          {rev.changed.length ? P.changedList(rev.changed.join(", ")) : null}{rev.added.length ? P.addedList(rev.added.join(", ")) : null}
          {rev.removed.length ? P.removedList(rev.removed.map((r) => `${r.key} (${r.reason})`).join(", ")) : null}
          {P.newReqs(rev.new_requirements)}</p>
      )}
      {conceptCheck && !outdated && ["draft", "awaiting_approval"].includes(plan.status) && (
        <section className="card concept-check" id="concept-check" data-testid="concept-check">
          <h2>{P.conceptCheck}</h2>
          <ReadMore text={conceptCheck.body as string} lines={4} />
          <PlanChangeCard projectId={projectId} messageId={conceptCheck.id as number} data={conceptCheck.data as ChangeData} state={checkProposals[String(conceptCheck.id)]} canDraft={canEdit || canApproveNow} locale={locale} />
          {canApproveNow && <form action={approvePlanNow.bind(null, projectId, planId, false)}><input type="hidden" name="anyway" value="1" />
            <SubmitButton variant="secondary" pendingText={P.approving}>{P.approveAnyway}</SubmitButton></form>}
          <p className="small muted">{P.conceptCheckNote}</p>
        </section>
      )}
      {(canEdit || canDecide || canApproveNow) && !outdated && (
        <section className="card approval-summary" id="approve-now" data-testid="approval-summary">
          <h2>{P.whatChanges} <HelpTip topic="approving-a-plan" /></h2>
          {impact && baseline ? <>
            {impact.review?.summary && <p data-testid="impact-summary">{impact.review.summary}</p>}
            <p>{emph(P.comparedWith(baseline.version), (x, i) => <strong key={i}>{x}</strong>)}</p>
            <ul className="impact-counts" data-testid="impact-counts">
              <li><strong>{impact.removed.length}</strong> {P.takenOut}</li>
              <li><strong>{impact.changed.length}</strong> {P.changed}</li>
              <li><strong>{impact.added.length}</strong> {P.added}</li>
              <li><strong>{impact.redoOrder.length}</strong> {P.toDo}</li>
              <li><strong>{impact.unchanged + impact.kept.length}</strong> {P.keptDone}</li>
            </ul>
            {impact.removed.length > 0 && <><h3>{P.takenOutH}</h3><ul className="list">{impact.removed.map((c) => <li key={c.key}>{c.title}</li>)}</ul></>}
            {impact.changed.length > 0 && <><h3>{P.changedH}</h3><ul className="list">{impact.changed.map((c) => (
              <li key={c.key}><strong>{c.title}</strong>{c.was !== c.title && <span className="small muted">{P.was(c.was)}</span>}
                {c.brief && <div className="small"><ReadMore text={P.now(c.brief)} lines={2} /></div>}</li>))}</ul></>}
            {impact.added.length > 0 && <><h3>{P.newH}</h3><ul className="list">{impact.added.map((c) => <li key={c.key}><strong>{c.title}</strong></li>)}</ul></>}
            {impact.redoOrder.length > 0 && <><h3>{P.order}</h3>
              <ol className="list" data-testid="redo-order">{impact.redoOrder.map((c) => <li key={c.key}><strong>{c.title}</strong> <span className="small muted">· {c.reason}</span></li>)}</ol></>}
            {impact.kept.length > 0 && <><h3>{P.stillValid}</h3>
              <p className="small muted">{P.stillValidText}</p>
              <ul className="list" data-testid="kept-steps">{impact.kept.map((c) => (
                <li key={c.key}><label className="inline"><input type="checkbox" name="redo" value={c.key} form="approve-form" /> <strong>{c.title}</strong></label>
                  <div className="small muted">{c.why}</div></li>))}</ul></>}
            {redoPrice != null && redoPrice > 0 && <p className="small" data-testid="redo-price">{P.redoPrice[0]}<strong>${redoPrice.toFixed(2)}</strong>{P.redoPrice[1]}</p>}
            {impactError && <p className="small warn-text">{impactError}</p>}
          </> : <p>{P.plainSummary(tasks?.length ?? 0, hours, gates)}</p>}
          <p className="small muted">{canApproveNow
            ? P.ownerNote
            : canEdit ? P.engineerNote : P.reviewerNote}</p>
          {canApproveNow && (
            <div className="row tight wrap approve-row" data-testid="approve-now">
              <form id="approve-form" action={approvePlanNow.bind(null, projectId, planId, true)}><SubmitButton variant="go" pendingText={P.approvingStarting}>{P.approveAndStart}</SubmitButton>{" "}
                <SubmitButton variant="secondary" formAction={approvePlanNow.bind(null, projectId, planId, false)} pendingText={P.approving}>{P.approveOnly}</SubmitButton></form>
            </div>
          )}
        </section>
      )}
      <div className="card row spread">
        <span className="small">
          {plan.status === "draft" && (canApproveNow ? P.draftOwner : P.draftEngineer)}
          {plan.status === "awaiting_approval" && P.awaiting}
          {plan.status === "approved" && P.approved}
          {plan.status === "approved" && reusedCount > 0 && <span data-testid="reused-count">{P.reused(reusedCount)}</span>}
          {plan.status === "superseded" && P.superseded}
        </span>
        <div className="row">
          {canEdit && !outdated && !canApproveNow && <form action={submitPlan.bind(null, projectId, planId)}><SubmitButton disabled={uncovered.length > 0}>{P.submit}</SubmitButton></form>}
          {canApproveNow && <form action={approvePlanNow.bind(null, projectId, planId, true)}><SubmitButton variant="go" pendingText={P.approvingStarting}>{P.approveThis}</SubmitButton></form>}
          {canRevise && <form action={revisePlan.bind(null, projectId, planId)}><SubmitButton variant="secondary">{P.newVersion}</SubmitButton></form>}
        </div>
      </div>

      {plan.status === "approved" && (
        <section>
          <h2>{P.workOnPlan}</h2>
          {(runs ?? []).length > 0 && (
            <ul className="list">{runs!.map((r) => (
              <li key={r.id}>
                <Link href={`/projects/${projectId}/runs/${r.id}`}><strong>{r.name || P.run}</strong></Link>
                <span className={`pill pill-${r.status}`}>{runState(r.status)}</span>
                <span className="muted small"> {P.mode[r.mode] ?? r.mode} · {new Date(r.created_at).toLocaleString(dateTag(locale))}{r.stop_reason ? ` · ${r.stop_reason}` : ""}</span>
              </li>
            ))}</ul>
          )}
          {activeRun && <p className="small muted">{P.activeRun}</p>}
          {canRun && (
            <form className="card stack" id="start-run" action={authorizeRun.bind(null, projectId, planId)}>
              <h3>{P.startWork}</h3>
              <p className="small muted">{P.startText}</p>
              <div className="row">
                <label>{P.name}<input name="name" placeholder={P.namePlaceholder} /></label>
                <label>{P.howOften}
                  <select name="mode" defaultValue={plan.supervision_mode ?? "guided"}>
                    <option value="guided">{P.modeOption.guided}</option>
                    <option value="professional">{P.modeOption.professional}</option>
                    <option value="autonomous">{P.modeOption.autonomous}</option>
                  </select>
                </label>
              </div>
              <div className="row">
                <label>{P.aiLimit}<input name="max_ai_spend_usd" type="number" min="0" step="0.01" defaultValue="5" required /></label>
                <label>{P.computeLimit}<input name="max_compute_spend_usd" type="number" min="0" step="0.01" defaultValue="1" required /></label>
                <label>{P.extraTries}<input name="max_retries_per_task" type="number" min="0" max="5" defaultValue="2" required /></label>
              </div>
              <fieldset className="row">
                <legend>{P.mayDo}</legend>
                {["low", "medium", "high", "critical"].map((r) => (
                  <label key={r} className="inline"><input type="checkbox" name="risk" value={r}
                    defaultChecked={r === "low" || r === "medium" || (r === "high" && riskInPlan.has("high"))}
                    disabled={r === "critical" && role !== "owner"} /> {risk(r)}</label>
                ))}
              </fieldset>
              <label className="inline" data-testid="auto-approve-option"><input type="checkbox" name="auto_approve" /> <span><strong>{P.straightThrough}</strong>{P.straightThroughText}</span></label>
              <label className="inline"><input type="checkbox" name="stop_on_failure" /> {P.stopOnFailure}</label>
              <div><SubmitButton pendingText={P.starting}>{P.startWork}</SubmitButton></div>
            </form>
          )}
        </section>
      )}

      {canDecide && !outdated && !canApproveNow && (
        <form className="card stack" action={decidePlan.bind(null, projectId, planId, true)}>
          <label>{P.yourNotes}<textarea name="note" rows={2} placeholder={P.notesPlaceholder} /></label>
          <div className="row">
            <SubmitButton pendingText={P.approving}>{P.approveThisPlain}</SubmitButton>
            <SubmitButton variant="danger" formAction={decidePlan.bind(null, projectId, planId, false)} pendingText={P.returning}>{P.sendBack}</SubmitButton>
          </div>
        </form>
      )}

      {uncovered.length > 0 && (
        <div className="banner banner-error">
          {P.uncovered(uncovered.map((r) => r.ref_code).join(", "))}
        </div>
      )}

      <section>
        <h2>{P.stepsByStage}</h2>
        <nav className="stage-index" aria-label={P.stagesLabel} data-testid="stage-index">
          {groups.map((g) => (
            <a key={g.stage} href={`#stage-${g.stage}`} className="stage-chip"><span className="stage-code">{g.stage}</span>
              <span>{P.stage[g.stage] ?? STAGE_NAME[g.stage as Stage]}<small>{P.nSteps(g.tasks.length)}{g.done ? P.nDone(g.done) : ""}</small></span></a>
          ))}
        </nav>
        {groups.map((g) => (
          <details key={g.stage} id={`stage-${g.stage}`} className="stage-group" open data-stage={g.stage}>
            <summary>
              <span className="stage-code">{g.stage}</span>
              <strong>{P.stage[g.stage] ?? STAGE_NAME[g.stage as Stage]}</strong>
              <span className="muted small">{P.nSteps(g.tasks.length)}{P.aboutH(Math.round(g.hours))}{g.gates ? P.askOk(g.gates) : ""}{g.risky ? P.highRisk(g.risky) : ""}</span>
              {plan.status === "approved" && <span className="stage-progress" title={P.doneOf(g.done, g.tasks.length)}><span style={{ width: `${Math.round((100 * g.done) / g.tasks.length)}%` }} /></span>}
            </summary>
            <ol className="tasks">
              {g.tasks.map(({ t, i }) => {
            const deps = (t.task_dependencies as { depends_on_task_id: string }[]).map((d) => keyOf.get(d.depends_on_task_id)).filter(Boolean);
            const treqs = (t.task_requirements as { requirement_id: string }[]).map((x) => reqById.get(x.requirement_id)).filter(Boolean) as Req[];
            const policy = (t.approval_policy ?? {}) as { required?: boolean; reason?: string | null };
            return (
              <li key={t.id} id={`task-${t.id}`} className="task card" data-key={t.key} data-after={deps.join(",")}>
                <span id={`key-${t.key}`} />
                <div className="row spread">
                  <h3><span className="muted">{i + 1}.</span> {t.title}</h3>
                  <div className="row tight">
                    <span className="pill">{work(t.discipline)}</span>
                    {t.board && <span className="pill" data-testid="task-board" title={P.boardTitle}>{P.board(t.board)}</span>}
                    <span className={`pill risk-${t.risk_level}`}>{risk(t.risk_level)}</span>
                    {policy.required && <span className="pill pill-gate" title={policy.reason ?? ""}>{P.asksOk}</span>}
                    {plan.status === "approved" && <span className={`pill pill-${t.status}`}>{stepState(t.status)}</span>}
                  </div>
                </div>
                {t.reused_from_task_id && (
                  <div className="row small" data-testid="reused">
                    <span className="pill pill-complete">{P.alreadyDone}</span>
                    <span className="muted">{P.unchangedSince(reusedFrom.get(t.reused_from_task_id))}</span>
                    {canRedo && <form action={redoTask.bind(null, projectId, plan.id, t.id)}><button type="submit" className="secondary small">{P.doAgain}</button></form>}
                  </div>
                )}
                {t.description && <ReadMore text={t.description} lines={3} />}
                {["components", "architecture", "power"].includes(t.discipline) && /\b(select(ion)?|choose|choice|module|som|radio|camera|display|battery|charger)\b/i.test(`${t.key} ${t.title}`) && (
                  <p className="small" data-testid="build-vs-buy-link"><Link href={`/projects/${projectId}/build-vs-buy?title=${encodeURIComponent(t.title)}`}>{P.buyIt}</Link>
                    <span className="muted">{P.buyText}</span></p>
                )}
                {(() => {
                  const b = t.basis as { mode: string; sources: string[]; reason: string; concerns?: string[]; alternatives?: string[] } | null;
                  if (!b) return null;
                  const label = P.basis[b.mode] ?? P.basis.new;
                  const pill = b.mode === "new" ? "draft" : b.mode === "replace" ? "replace" : "complete";
                  return <div className="small" data-testid="basis" data-mode={b.mode}>
                    <p><span className={`pill pill-${pill}`}>{label}</span>
                      {b.sources.length > 0 && <> {b.sources.map((x) => { const inp = inputs.find((i) => i.id === x);
                        return <span key={x}><strong title={inp?.label}>{x}</strong>{(inp?.kind === "register_item" || inp?.kind === "part") && <span className="muted"> {inp.label}</span>}</span>; })
                        .flatMap((el, k) => (k ? [", ", el] : [el]))}</>} {b.reason}</p>
                    {!!b.concerns?.length && <p data-testid="basis-concerns"><strong>{P.concerns}</strong> {b.concerns.join("; ")}</p>}
                    {!!b.alternatives?.length && <p data-testid="basis-alternatives"><strong>{P.alternatives}</strong> {b.alternatives.join("; ")}</p>}
                  </div>;
                })()}
                <details className="small tech-details"><summary>{P.tech}</summary>
                <dl className="facts small">
                  <dt>{P.stepCode}</dt><dd className="mono">{P.stageOf(t.key, t.stage)}</dd>
                  <dt>{P.after}</dt><dd>{deps.length ? deps.map((k) => titleOfKey.get(k!) ?? k).join(", ") : <span className="muted">{P.startsFirst}</span>}</dd>
                  <dt>{P.meets}</dt>
                  <dd>{treqs.length ? treqs.map((r) => (
                    <span key={r.id} className="chip mono" title={`${r.text}\n\n§ ${r.source_section ?? ""}: "${r.source_excerpt ?? ""}"`}>{r.ref_code}</span>
                  )) : <span className="muted">—</span>}</dd>
                  <dt>{P.doneWhen}</dt>
                  <dd><ul>{(t.acceptance_tests as AcceptanceTest[]).map((a) => (
                    <li key={a.id}>{a.description} <span className="muted">({a.validationKind ?? a.method.replace("_", " ")})</span></li>
                  ))}</ul></dd>
                  {t.required_tools?.length > 0 && <><dt>{P.tools}</dt><dd className="mono">{t.required_tools.join(", ")}</dd></>}
                  {t.estimated_hours != null && <><dt>{P.time}</dt><dd>{P.timeH(t.estimated_hours)}</dd></>}
                  {policy.required && policy.reason && <><dt>{P.whyOk}</dt><dd>{policy.reason}</dd></>}
                </dl>
                </details>
                {canEdit && (
                  <details>
                    <summary>{P.editStep}</summary>
                    <form action={updateTask.bind(null, projectId, planId, t.id)} className="stack">
                      <label>{P.title}<input name="title" defaultValue={t.title} required /></label>
                      <label>{P.description}<textarea name="description" rows={3} defaultValue={t.description ?? ""} /></label>
                      <div className="row">
                        <label>{P.risk}
                          <select name="risk_level" defaultValue={t.risk_level}>
                            {["low", "medium", "high", "critical"].map((r) => <option key={r} value={r}>{risk(r)}</option>)}
                          </select>
                        </label>
                        <label>{P.estimate}<input name="estimated_hours" type="number" min="0" step="0.5" defaultValue={t.estimated_hours ?? ""} /></label>
                        <label>{P.stageField}
                          <select name="stage" defaultValue={t.stage}>
                            {STAGES.map((s) => <option key={s} value={s}>{s} {P.stage[s] ?? STAGE_NAME[s]}</option>)}
                          </select>
                        </label>
                        <label className="inline"><input type="checkbox" name="approval_required" defaultChecked={policy.required} /> {P.gate}</label>
                      </div>
                      <label>{P.gateReason}<input name="approval_reason" defaultValue={policy.reason ?? ""} /></label>
                      <div><SubmitButton pendingText={P.saving}>{P.saveStep}</SubmitButton></div>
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
            <div className="card"><h3>{P.deferred}</h3>
              <ul>{deferred.map((d) => <li key={d.ref}><span className="mono">{d.ref}</span> — {d.reason}</li>)}</ul></div>
          )}
          {(plan.assumptions as string[]).length > 0 && (
            <div className="card"><h3>{P.assumes}</h3><ul>{(plan.assumptions as string[]).map((a, i) => <li key={i}>{a}</li>)}</ul></div>
          )}
          {(gen.adjustments ?? []).length > 0 && (
            <div className="card" data-testid="adjustments"><h3>{P.adjusted(gen.adjustments!.length)}</h3>
              <p className="small muted">{P.adjustedText}</p>
              <ul>{gen.adjustments!.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
          )}
        </section>
      )}

      {(approvals ?? []).length > 0 && (
        <section>
          <h2>{P.decisions}</h2>
          <ul className="list">{approvals!.map((a) => (
            <li key={a.id}><span className={`pill pill-${a.status}`}>{P.approval[a.status] ?? a.status}</span> {a.reason}
              {a.response_note && <span className="muted"> — “{a.response_note}”</span>}
              <span className="muted small"> {new Date(a.responded_at ?? a.requested_at).toLocaleString(dateTag(locale))}</span></li>
          ))}</ul>
        </section>
      )}
    </main>
  );
}
