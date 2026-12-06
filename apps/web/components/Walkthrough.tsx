import Link from "next/link";
import { HelpTip } from "@/components/Help";
import { getLocale } from "@/lib/i18n";
import { walkthrough } from "@/lib/walkthrough";

/**
 * The first-time walkthrough on the project overview: which of the five set-up steps comes next, in one sentence, with
 * one button that goes straight there. Once a plan exists it points at the next thing instead (approve the plan, then
 * start the work), and disappears when the work has started.
 */
export async function Walkthrough({ projectId, stepDone, plan, building, runs }: {
  projectId: string; stepDone: boolean[]; building: boolean; runs: number;
  plan: { id: string; status: string; approved: string | null } | null;
}) {
  const { steps: WALK_STEPS, after: AFTER_SETUP, text: WALK_TEXT } = walkthrough(await getLocale());
  const of = WALK_STEPS.length;
  if (!plan && !building) {
    const open = stepDone.findIndex((d) => !d);
    const n = (open < 0 ? of - 1 : open) + 1;
    const s = WALK_STEPS[n - 1]!;
    return (
      <section className="card walkthrough" data-testid="walkthrough" data-step={n}>
        <p className="eyebrow tech">{WALK_TEXT.heading} · {WALK_TEXT.stepOf(n, of)} <HelpTip topic="getting-started" /></p>
        <h2 className="walk-title">{s.title}</h2>
        <p>{s.intro}</p>
        <ol className="walk-dots" aria-label={WALK_TEXT.doneOf(stepDone.filter(Boolean).length, of)}>
          {WALK_STEPS.map((w, k) => (
            <li key={k} className={`${stepDone[k] ? "done" : ""}${k + 1 === n ? " now" : ""}`}>
              <Link href={`/projects/${projectId}/setup?step=${k + 1}`}><span className="step-num">{stepDone[k] ? "✓" : k + 1}</span> {w.short}</Link>
            </li>
          ))}
        </ol>
        <Link className="btn btn-primary" href={`/projects/${projectId}/setup?step=${n}`}>{s.title} →</Link>
      </section>
    );
  }
  const next = building ? AFTER_SETUP.building : plan?.approved ? (runs ? null : AFTER_SETUP.start) : AFTER_SETUP.approve;
  if (!next) return null;
  const href = `/projects/${projectId}/plans/${plan?.approved ?? plan?.id}${plan?.approved ? "#start-run" : ""}`;
  return (
    <section className="card walkthrough" data-testid="walkthrough" data-step="after">
      <p className="eyebrow tech">{WALK_TEXT.heading} · {WALK_TEXT.doneOf(of, of)}</p>
      <h2 className="walk-title">{WALK_TEXT.next(next.title)}</h2>
      <p>{next.intro}</p>
      {next.button && plan && <Link prefetch={false} className="btn btn-primary" href={href}>{next.button}</Link>}
    </section>
  );
}
