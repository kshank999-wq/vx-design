import type { PlanWords } from "@/lib/plan-words";

type Problem = { problem: string; cause: string; solution: string; who: string; task_keys: string[] };
export type AddendumInfo = { of_version: number; remaining: string; problems: Problem[] };

/** The addendum part of a plan made by "Revise and Update Plan": what is left, and each problem with its cause and solution. */
export function PlanAddendum({ a, P, stepHref }: { a: AddendumInfo; P: PlanWords; stepHref: (key: string) => string }) {
  return (
    <section className="card" data-testid="plan-addendum">
      <p className="small muted">{P.addendumOf(a.of_version)}</p>
      <h2>{P.whatsLeft}</h2>
      <p data-testid="addendum-remaining">{a.remaining}</p>
      <h2>{P.problemsTitle}</h2>
      {a.problems.length ? (
        <ol className="list" data-testid="addendum-problems">
          {a.problems.map((p, i) => (
            <li key={i}>
              <strong>{p.problem}</strong> <span className="pill small">{P.who[p.who] ?? p.who}</span>
              {p.cause && <div className="small"><em>{P.cause}:</em> {p.cause}</div>}
              <div className="small"><em>{P.solution}:</em> {p.solution}</div>
              {p.task_keys.length > 0 && <div className="small muted">{P.stepsList}{p.task_keys.map((k, j) => <span key={k}>{j ? ", " : ""}<a href={stepHref(k)}>{k}</a></span>)}</div>}
            </li>
          ))}
        </ol>
      ) : <p className="small muted">{P.noProblems}</p>}
    </section>
  );
}
