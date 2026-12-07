import type { PlanChanges } from "@vx/planning";
import { SubmitButton } from "@/components/SubmitButton";
import { CostHint } from "@/components/CostHint";
import type { Estimate } from "@/lib/cost-estimate";
import { getLocale } from "@/lib/i18n";
import { localeTag, planCardWords } from "@/lib/plan-card-words";

/**
 * What has been added or changed since the latest plan, with a button to work it into that plan (only the changes are
 * planned) and a secondary one to plan again from scratch. Hidden while a plan is being made.
 */
export async function PlanChangesNotice({ changes, action, fresh, canEdit, building, cost }: {
  changes: PlanChanges | null; action?: () => Promise<void>; fresh?: () => Promise<void>; canEdit: boolean; building?: boolean;
  cost?: { update: Estimate; fresh: Estimate };
}) {
  if (!changes?.items.length || building) return null;
  const locale = await getLocale();
  const T = planCardWords(locale);
  return (
    <div className="card notice-changes" data-testid="plan-changes">
      <strong>{T.newSince(changes.version)}</strong>
      <span className="muted small">{T.made(new Date(changes.since).toLocaleString(localeTag(locale)))}</span>
      <ul className="small">{changes.items.map((x) => <li key={x}>{x}</li>)}</ul>
      {canEdit && action ? (
        <div className="row">
          <form action={action} className="stack tight">
            <SubmitButton pendingText={T.starting}>{T.update(changes.version)}</SubmitButton>
            <CostHint e={cost?.update} />
          </form>
          {fresh && <form action={fresh} className="stack tight"><SubmitButton variant="secondary" pendingText={T.starting}>{T.rebuild}</SubmitButton>
            <CostHint e={cost?.fresh} /></form>}
          <span className="small muted">{T.updateNote}</span>
        </div>
      ) : <p className="small muted">{T.engineerCan}</p>}
    </div>
  );
}
