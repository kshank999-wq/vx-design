import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { carryOnAfterChat, declinePlanChange, draftPlanChange } from "@/app/projects/[projectId]/workspace/actions";
import type { ProposalState } from "@/lib/plan-proposals";
import type { Locale } from "@/lib/locale";
import { planCardWords, type PlanCardWords } from "@/lib/plan-card-words";

interface Change { action: string; task_key: string | null; title: string; description?: string }
export interface ChangeData {
  suggested_plan_change?: Change | null; more_plan_changes?: Change[]; discrepancies?: string[]; new_information?: boolean; paused_runs?: string[];
}

function describe(c: Change, T: PlanCardWords): string {
  return c.action === "add_task" ? T.add(c.title) : c.action === "remove_task" ? T.remove(c.task_key, c.title) : T.change(c.task_key, c.title);
}

/**
 * A plan change the design agent proposed: the differences it found, the changes, and where the decision stands. The state
 * comes from the database (see lib/plan-proposals), so it reads the same in the workspace, on the run page, in the corner
 * chat and on the questions page. Only open proposals have buttons; out-of-date and declined ones shrink to one line.
 */
export function PlanChangeCard({ projectId, messageId, data, state, canDraft, locale = "en" }: {
  projectId: string; messageId: number; data: ChangeData; state?: ProposalState | null; canDraft: boolean; locale?: Locale;
}) {
  const T = planCardWords(locale);
  const changes = [data.suggested_plan_change, ...(data.more_plan_changes ?? [])].filter((c): c is Change => !!c);
  const diffs = data.discrepancies ?? [];
  if (!changes.length && !diffs.length) return null;
  const s = state ?? { state: "open" as const };
  const plan = s.planId ? `/projects/${projectId}/plans/${s.planId}` : null;
  if (s.state === "outdated" || s.state === "declined") {
    return (
      <p className="plan-change-closed small muted" data-testid="plan-change-closed">
        {T.closed} ({changes.map((c) => describe(c, T)).join("; ") || T.differences(diffs.length)}):{" "}
        {s.state === "declined" ? T.declined : <>{T.outOfDate} {s.note}.</>}
        {s.state === "outdated" && plan && <> <Link href={plan}>{T.seeV(s.planVersion)}</Link></>}
      </p>
    );
  }
  const approved = s.state === "drafted" && s.planStatus && ["approved", "superseded"].includes(s.planStatus);
  return (
    <div className={`plan-change-card${approved ? " plan-change-done" : ""}`} data-testid="plan-change">
      {diffs.length > 0 && (<><strong>{T.diffsFound}</strong><ul>{diffs.map((d, i) => <li key={i}>{d}</li>)}</ul></>)}
      {changes.length > 0 && (<><strong>{T.closed}</strong><ul>{changes.map((c, i) => <li key={i}>{describe(c, T)}</li>)}</ul></>)}
      {s.state === "drafted" && plan && !canDraft ? (
        <p className="small muted">{approved ? T.approvedIn(s.planVersion) : T.draftedAs(s.planVersion)}</p>
      ) : s.state === "drafted" && plan ? (
        <p className="small">{approved
          ? <>{T.approvedInLink} <Link href={plan}>{T.planV(s.planVersion)}</Link>.</>
          : <><Link href={plan}>{T.draftedReview(s.planVersion, s.planStatus === "awaiting_approval")}</Link></>}</p>
      ) : canDraft ? (
        <>
          {(data.paused_runs ?? []).length > 0 && <p className="small"><strong>{T.paused}</strong>{T.untilDecide}</p>}
          <div className="row tight wrap">
            {changes.length > 0 && <form action={draftPlanChange.bind(null, projectId, messageId)}><SubmitButton pendingText={T.drafting}>{T.yes}</SubmitButton></form>}
            {(data.paused_runs ?? []).length > 0
              ? <form action={carryOnAfterChat.bind(null, projectId, messageId)}><SubmitButton variant="secondary" pendingText={T.resuming}>{T.carryOn}</SubmitButton></form>
              : <form action={declinePlanChange.bind(null, projectId, messageId)}><SubmitButton variant="secondary" pendingText={T.saving}>{T.notNeeded}</SubmitButton></form>}
          </div>
          <p className="small muted">{T.yesNote}</p>
        </>
      ) : <p className="small muted">{T.othersDecide}</p>}
    </div>
  );
}
