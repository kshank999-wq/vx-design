import Link from "next/link";
import { notFound } from "next/navigation";
import { Banner } from "@/components/Banner";
import { PrintButton } from "@/components/PrintButton";
import { requireUser } from "@/lib/auth";
import { getLocale } from "@/lib/i18n";
import { localeTag } from "@/lib/plan-card-words";
import { statusWords } from "@/lib/status-words";
import { designStatus, type StatusTask, type HoldKind, type StepLine } from "@/lib/design-status";

const LINK: Record<string, (p: string) => string> = {
  runs: (p) => `/projects/${p}/runs`, questions: (p) => `/projects/${p}/questions`, todo: (p) => `/projects/${p}/todo`,
  inputs: (p) => `/projects/${p}/inputs`, stages: (p) => `/projects/${p}/stages`, plan: (p) => `/projects/${p}/plan`,
  workspace: (p) => `/projects/${p}/workspace`,
};

/**
 * What's holding up the design: what is done, being worked on, waiting for an OK, can continue now and waits on other
 * parts (per area), and every hold-up (decisions, files, fixes, tools, limits, runs) with what it holds up and what
 * clears it. Printable. Costs never appear here.
 */
export default async function StatusPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const locale = await getLocale();
  const T = statusWords(locale);
  const { projectId } = await params;
  const { error, notice } = await searchParams;
  const { supabase } = await requireUser();
  const [{ data: project }, { data: plan }] = await Promise.all([
    supabase.from("projects").select("name, stage_gates").eq("id", projectId).maybeSingle(),
    supabase.from("plans").select("id, version").eq("project_id", projectId).eq("status", "approved").maybeSingle(),
  ]);
  if (!project) notFound();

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
    gates: { enabled: !!project.stage_gates, unlocked: new Set(stageRows.filter((r) => r.unlocked).map((r) => r.stage)),
             blockers: new Map(stageRows.map((r) => [r.stage, (r.blockers ?? []).map((b) => b.text)])) },
  }, T);
  const today = new Date().toLocaleDateString(localeTag(locale), { year: "numeric", month: "long", day: "numeric" });
  const kinds = (Object.keys(T.kinds) as HoldKind[]).filter((k) => S.holdups.some((h) => h.kind === k));
  const cell = (xs: StepLine[]) => xs.length ? (
    <ul className="status-cell">{xs.map((x) => <li key={x.id}>{x.title}{x.note && <span className="muted"> — {x.note}</span>}</li>)}</ul>
  ) : <span className="muted">{T.none}</span>;

  return (
    <main className="todo-page status-page">
      <p className="crumbs no-print"><Link href="/projects">{T.projects}</Link> / <Link href={`/projects/${projectId}`}>{project.name}</Link> /</p>
      <div className="todo-head">
        <div>
          <h1>{T.title}</h1>
          <p className="todo-meta" data-testid="status-meta"><strong>{project.name}</strong>{plan ? T.planV(plan.version) : null} · {today}</p>
        </div>
        <PrintButton label={T.print} />
      </div>
      <Banner error={error} notice={notice} />
      <p className="lead">{T.lead}</p>
      {S.total > 0 && <p className="status-summary" data-testid="status-summary">{T.summary(S)}</p>}

      <section data-testid="holdups">
        <h2>{T.holdupsTitle(S.holdups.length)}</h2>
        {S.holdups.length === 0 && <p className="card">{T.nothingHolds}</p>}
        {kinds.map((k) => (
          <div key={k} className="status-kind" data-testid={`holdups-${k}`}>
            <h3>{T.kinds[k]}</h3>
            <ol className="todo-list">
              {S.holdups.filter((h) => h.kind === k).map((h) => (
                <li key={h.id} className={`todo-item status-hold status-${k}`} data-testid="holdup">
                  <div className="todo-body">
                    <div className="todo-title"><strong>{h.title}</strong></div>
                    {h.detail && <p className="muted status-detail">{h.detail}</p>}
                    <p><strong>{T.toClear}</strong>{h.clear}</p>
                    <p className="status-holds">{h.holds.length ? <><strong>{T.holds(h.holds.length)}</strong>{h.holds.join(", ")}</> : <span className="muted">{T.holdsNone}</span>}</p>
                    <p className="no-print"><Link className="btn btn-small" href={LINK[h.link]!(projectId)}>{T.openOn(T.open[h.link] ?? h.link)}</Link></p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </section>

      {S.areas.length > 0 && (
        <section data-testid="areas">
          <h2>{T.areasTitle}</h2>
          <p className="muted">{T.areasLead}</p>
          <div className="status-table-wrap">
            <table className="small status-table">
              <thead><tr><th>{T.cols.area}</th><th>{T.cols.done}</th><th>{T.cols.working}</th><th>{T.cols.awaiting}</th><th>{T.cols.canContinue}</th><th>{T.cols.waiting}</th></tr></thead>
              <tbody>
                {S.areas.map((a) => (
                  <tr key={a.name} data-testid="area-row">
                    <th scope="row">{a.name}</th>
                    <td>{cell(a.done)}</td><td>{cell(a.working)}</td><td>{cell(a.awaiting)}</td><td>{cell(a.canContinue)}</td><td>{cell(a.waiting)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
