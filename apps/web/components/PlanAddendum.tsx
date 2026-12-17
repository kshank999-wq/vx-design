import type { PlanWords } from "@/lib/plan-words";
import { ReadAloud } from "@/components/VoiceTools";

type Problem = { problem: string; cause: string; solution: string; who: string; task_keys: string[] };
export type AddendumInfo = { of_version: number; remaining: string; problems: Problem[] };

/** "What's left" as separate items: the lines the writer gave, or else its sentences (older plans wrote one paragraph). */
export function remainingItems(text: string): string[] {
  const strip = (t: string) => t.replace(/^\s*(?:\d+[.)]|[-*\u2022])\s*/, "").trim();
  const lines = text.split(/\n+/).map(strip).filter(Boolean);
  if (lines.length > 1) return lines;
  return (lines[0] ?? "").split(/(?<=[.;!?])\s+(?=[A-Z0-9("])/).map((t) => t.trim()).filter(Boolean);
}

/** The addendum part of a plan made by "Revise and Update Plan": what is left, and each problem with its cause and solution. */
export function PlanAddendum({ a, P, stepHref }: { a: AddendumInfo; P: PlanWords; stepHref: (key: string) => string }) {
  const left = remainingItems(a.remaining);
  const spoken = [P.whatsLeft, ...left.map((t, i) => `${i + 1}. ${t}`), P.problemsTitle,
    ...a.problems.map((p, i) => `${i + 1}. ${p.problem}. ${p.cause ? `${P.cause}: ${p.cause}. ` : ""}${P.solution}: ${p.solution}`)].join("\n");
  return (
    <section className="card" data-testid="plan-addendum">
      <p className="small muted">{P.addendumOf(a.of_version)}</p>
      <div className="row tight wrap"><h2>{P.whatsLeft}</h2><ReadAloud text={spoken} /></div>
      <ol className="list" data-testid="addendum-remaining">{left.map((t, i) => <li key={i}>{t}</li>)}</ol>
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
