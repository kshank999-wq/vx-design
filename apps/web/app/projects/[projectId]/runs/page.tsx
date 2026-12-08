import Link from "next/link";
import { words } from "@/lib/words";
import { getLocale } from "@/lib/i18n";
import { runWords } from "@/lib/run-words";
import { localeTag } from "@/lib/plan-card-words";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { runNumbers } from "@/lib/run-label";
import { restartRun } from "./[runId]/actions";

const GOING = ["pending", "running", "paused"];

/**
 * Every run of the project: the ones going first (green), then the rest, newest first. Each opens its page, and any
 * run that is not going can be restarted from here once its problem is dealt with.
 */
export default async function RunsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const locale = await getLocale();
  const { RUN_STATE } = words(locale);
  const R = runWords(locale);
  const { projectId } = await params;
  const { supabase, userId } = await requireUser();
  const [{ data: runs }, { data: me }] = await Promise.all([
    supabase.from("runs").select("id, name, status, mode, stop_reason, created_at, finished_at, max_ai_spend_usd, plan_id, plans(version)")
      .eq("project_id", projectId).order("created_at", { ascending: false }).limit(100),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
  ]);
  const canControl = me?.role === "owner" || me?.role === "engineer";
  const ids = (runs ?? []).map((r) => r.id);
  const [{ data: costs }, { data: live }] = ids.length ? await Promise.all([
    supabase.from("cost_events").select("run_id, cost_usd").in("run_id", ids),
    supabase.from("executions").select("run_id, tasks(title)").in("run_id", ids).eq("status", "running"),
  ]) : [{ data: [] }, { data: [] }];
  const workingOn = (id: string) => (live ?? []).filter((e) => e.run_id === id).map((e) => (e.tasks as unknown as { title: string } | null)?.title ?? R.aStep);
  const spent = (id: string) => (costs ?? []).filter((c) => c.run_id === id).reduce((n, c) => n + Number(c.cost_usd), 0);
  const all = runs ?? [];
  const nums = runNumbers(all);
  const label = (r: { id: string; name: string | null }) => R.run(nums.get(r.id), r.name);
  const sorted = [...all.filter((r) => r.status === "running" || r.status === "pending"), ...all.filter((r) => r.status === "paused"),
    ...all.filter((r) => !GOING.includes(r.status))];
  const replaced = (r: { status: string; stop_reason: string | null }) => r.status === "canceled" && /^Replaced by /.test(r.stop_reason ?? "");
  const goingOn = (planId: string, id: string) => all.find((o) => o.plan_id === planId && o.id !== id && GOING.includes(o.status));
  return (
    <main>
      <h1>{R.runs}</h1>
      <p className="muted">{R.runsIntro}</p>
      <div className="runs-list" data-testid="runs">
        {sorted.map((r) => {
          const going = GOING.includes(r.status) && r.status !== "paused";
          const other = goingOn(r.plan_id, r.id);
          return (
            <article key={r.id} className={`card run-row ${going ? "going" : ["stopped", "paused"].includes(r.status) ? "held" : ""}`} data-run={r.id}>
              <div>
                <div className="row tight wrap">
                  <span className={`run-light run-light-${replaced(r) ? "replaced" : r.status}`} aria-hidden="true" />
                  <strong><Link href={`/projects/${projectId}/runs/${r.id}`}>{label(r)}</Link></strong>
                  <span className={`pill pill-${replaced(r) ? "replaced" : r.status}`}>{replaced(r) ? R.replaced : RUN_STATE[r.status] ?? r.status}</span>
                  <span className="small muted">{R.listMeta((r.plans as unknown as { version: number }).version, new Date(r.created_at).toLocaleString(localeTag(locale)), spent(r.id).toFixed(2), Number(r.max_ai_spend_usd).toFixed(0))}</span>
                </div>
                {going && <p className="small" style={{ margin: "6px 0 0" }}>{workingOn(r.id).length ? <>{R.workingOnList}<strong>{workingOn(r.id).join(", ")}</strong></> : r.status === "pending" ? R.startingDots : R.betweenSteps}</p>}
                {r.stop_reason && !going && <p className="small" style={{ margin: "6px 0 0" }}>{r.status === "stopped" ? R.stopped : ""}{r.stop_reason}</p>}
                {other && !going && <p className="small muted" style={{ margin: "4px 0 0" }}>{R.goingInList(label(other), ["canceled", "failed"].includes(r.status))}</p>}
              </div>
              <div className="row tight">
                <Link className="btn btn-secondary" href={`/projects/${projectId}/runs/${r.id}`}>{R.open}</Link>
                {canControl && !GOING.includes(r.status) && !(["canceled", "failed"].includes(r.status) && other) && (
                  <form action={restartRun.bind(null, projectId, r.id)}>
                    <SubmitButton pendingText={R.restarting}>{["canceled", "failed"].includes(r.status) ? R.startAgainShort : R.restartShort}</SubmitButton>
                  </form>
                )}
              </div>
            </article>
          );
        })}
        {!all.length && <p className="muted">{R.noRuns}</p>}
      </div>
    </main>
  );
}
