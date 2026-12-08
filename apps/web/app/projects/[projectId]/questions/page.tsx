import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { PlanProposals } from "@/components/PlanProposals";
import { notFound } from "next/navigation";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { acceptAllRecommendations, answerQuestion, askAboutQuestion, explainChoices } from "./actions";
import { QREF_RE, askedPart } from "@/lib/question-ref";
import { DictateButton, ReadAloud } from "@/components/VoiceTools";
import { getLocale } from "@/lib/i18n";
import { questionsWords } from "@/lib/questions-words";
import { localeTag } from "@/lib/plan-card-words";


interface Q {
  id: string; question: string; why: string | null; recommendation: string; options: string[] | null; option_effects: string[] | null; status: string;
  answer: string | null; answered_at: string | null; created_at: string; tasks: { title: string } | null;
}

export default async function QuestionsPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const locale = await getLocale();
  const T = questionsWords(locale);
  const tag = localeTag(locale);
  const { projectId } = await params;
  const { error, notice } = await searchParams;
  const { supabase, userId } = await requireUser();
  const [{ data: project }, { data: me }, { data: runs }, { data: rows }] = await Promise.all([
    supabase.from("projects").select("name").eq("id", projectId).maybeSingle(),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("runs").select("id, status, name").eq("project_id", projectId).order("created_at", { ascending: false }).limit(1),
    supabase.from("project_questions").select("id, question, why, recommendation, options, option_effects, status, answer, answered_at, created_at, tasks(title)")
      .eq("project_id", projectId).order("created_at"),
  ]);
  if (!project) notFound();
  // Questions asked about a question ("I have a question about this"), each with the assistant's reply after it.
  const { data: recent } = await supabase.from("project_messages").select("id, author_kind, body, created_at").eq("project_id", projectId).order("id", { ascending: false }).limit(600);
  const msgs = [...(recent ?? [])].reverse();
  const asked = new Map<string, { ask: string; reply: string | null; at: string }[]>();
  (msgs ?? []).forEach((m, i) => {
    const ref = m.author_kind === "user" ? QREF_RE.exec(m.body ?? "") : null;
    if (!ref) return;
    const next = (msgs ?? []).slice(i + 1).find((n) => n.author_kind === "assistant");
    const reply = next && !(msgs ?? []).slice(i + 1, (msgs ?? []).indexOf(next)).some((n) => n.author_kind === "user") ? next.body : null;
    asked.set(ref[1]!, [...(asked.get(ref[1]!) ?? []), { ask: askedPart(m.body), reply, at: m.created_at }]);
  });
  const canAnswer = ["owner", "engineer", "reviewer", "client"].includes(me?.role ?? "");
  const qs = (rows ?? []) as unknown as Q[];
  const open = qs.filter((q) => q.status === "open");
  const done = qs.filter((q) => q.status !== "open").reverse();
  // Grouped by the step that raised them, in the order they came up.
  const groups = new Map<string, Q[]>();
  for (const q of open) { const k = q.tasks?.title ?? T.general; groups.set(k, [...(groups.get(k) ?? []), q]); }

  return (
    <main className="questions-page">
      <p className="crumbs"><Link href="/projects">{T.projects}</Link> / <Link href={`/projects/${projectId}`}>{project.name}</Link> /</p>
      <h1>{T.title} <HelpTip topic="questions" /></h1>
      <Banner error={error} notice={notice} />
      {me && me.role !== "client" && <PlanProposals supabase={supabase} projectId={projectId} canDraft={me.role === "owner" || me.role === "engineer"} />}
      <p className="lead">{T.lead[0]}<strong>{T.lead[1]}</strong>{T.lead[2]}</p>
      {open.length > 0 ? (
        <>
          <div className="card row spread q-summary">
            <span><strong>{T.openQs(open.length)}</strong>{T.fromSteps(groups.size)}{done.length ? T.alreadyAnswered(done.length) : ""}</span>
            {canAnswer && <form action={acceptAllRecommendations.bind(null, projectId)}><SubmitButton variant="secondary" pendingText={T.saving}>{T.useAll}</SubmitButton></form>}
          </div>
          {[...groups].map(([step, list]) => (
            <section key={step} className="q-group">
              <h2><span className="muted small">{T.raisedBy}</span> {step}</h2>
              {list.map((q, i) => (
                <article key={q.id} id={`q-${q.id}`} className="card q-card" data-testid="question">
                  <div className="q-num">{i + 1}</div>
                  <div className="q-body">
                    <div className="row spread q-head"><h3>{q.question}</h3>
                      <ReadAloud text={T.readAloud(q.question, q.why, q.recommendation, (q.options ?? []).map((o, k) => `${o}${q.option_effects?.[k] ? `: ${q.option_effects[k]}` : ""}`).join("; "))} /></div>
                    {q.why && <p className="q-why"><strong>{T.whyMatters}</strong> {q.why}</p>}
                    <div className="q-rec" data-testid="recommendation"><span className="q-rec-badge">{T.recommended}</span><p>{q.recommendation}</p>
                      <p className="small muted">{T.followsUntil}</p></div>
                    <details className="q-ask" open={(asked.get(q.id) ?? []).length > 0} data-testid="ask-about">
                      <summary>{T.askAbout}</summary>
                      {(asked.get(q.id) ?? []).map((a, n) => (
                        <div key={n} className="q-ask-pair">
                          <p className="q-ask-you"><strong>{T.youAsked}</strong> {a.ask}</p>
                          <div className="q-ask-reply">{a.reply ? <>{a.reply.split(/\n{2,}/).map((para, k) => <p key={k}>{para}</p>)}<ReadAloud text={a.reply} /></> : <p className="muted">{T.noReply}</p>}</div>
                        </div>))}
                      {canAnswer && (
                        <form className="stack tight" action={askAboutQuestion.bind(null, projectId, q.id)}>
                          <div className="row tight wrap">
                            <textarea id={`ask-${q.id}`} name="ask" rows={2} required maxLength={2000} className="q-input"
                              placeholder={T.askPlaceholder} aria-label={T.askLabel(q.question)} />
                            <div className="stack tight">
                              <DictateButton target={`ask-${q.id}`} />
                              <SubmitButton variant="secondary" pendingText={T.asking}>{T.ask}</SubmitButton>
                            </div>
                          </div>
                          <p className="small muted">{T.explainsHere}</p>
                        </form>)}
                    </details>
                    {canAnswer ? (
                      <form className="stack" action={answerQuestion.bind(null, projectId, q.id)}>
                        {(q.options ?? []).length > 0 && (
                          <>
                            <p className="small"><strong>{T.pickOne}</strong> {(q.option_effects ?? []).length ? T.eachSays : ""}</p>
                            <ul className="q-choices" data-testid="choices">{q.options!.map((o, k) => (
                              <li key={o} className={k === 0 ? "q-choice q-choice-rec" : "q-choice"}>
                                <button type="submit" name="answer" value={o} className={`btn ${k === 0 ? "q-opt-rec" : "btn-secondary"}`}>{k === 0 ? `★ ${o}` : o}</button>
                                {q.option_effects?.[k] && <span className="q-effect" data-testid="choice-effect">{q.option_effects[k]}</span>}
                              </li>
                            ))}</ul>
                          </>
                        )}
                        <div className="row tight wrap">
                          <textarea id={`answer-${q.id}`} name="custom" rows={2} placeholder={T.ownPlaceholder} aria-label={T.answerLabel(q.question)} className="q-input" />
                          <div className="stack tight">
                            <DictateButton target={`answer-${q.id}`} />
                            <SubmitButton name="answer" value="__custom" pendingText={T.saving}>{T.saveAnswer}</SubmitButton>
                          </div>
                        </div>
                        <div className="row tight wrap small">
                          <SubmitButton variant="secondary" name="answer" value="__recommended" pendingText={T.saving}>{T.useRec}</SubmitButton>
                          <SubmitButton variant="secondary" name="answer" value="__dismiss" pendingText={T.saving}>{T.notApply}</SubmitButton>
                        </div>
                      </form>
                    ) : <p className="small muted">{T.ownerAnswers}</p>}
                    {canAnswer && (q.options ?? []).length > 0 && !(q.option_effects ?? []).length && (
                      <form action={explainChoices.bind(null, projectId, q.id)} className="q-explain">
                        <SubmitButton variant="secondary" pendingText={T.explaining}>{T.explain}</SubmitButton>
                        <span className="small muted">{T.explainNote}</span>
                      </form>
                    )}
                  </div>
                </article>
              ))}
            </section>
          ))}
        </>
      ) : (
        <div className="card q-allset" data-testid="all-answered">
          <p><strong>{T.allAnswered}</strong>{T.newAppear}</p>
          {runs?.[0] && ["stopped", "completed"].includes(runs[0].status) && (
            <p>{T.runStopped[0]}<strong>{T.runStopped[1]}</strong>{T.runStopped[2]}<Link className="btn" href={`/projects/${projectId}/runs/${runs[0].id}#continue-run`}>{T.goRun}</Link></p>
          )}
          {runs?.[0] && ["running", "pending"].includes(runs[0].status) && <p>{T.runWorking}<Link href={`/projects/${projectId}/runs/${runs[0].id}`}>{T.watchRun}</Link></p>}
        </div>
      )}
      {done.length > 0 && (() => {
        // Newest first, one collapsible box per question: answered, when, and the answer in its own coloured box.
        const sorted = [...done].sort((x, y) => (y.answered_at ?? y.created_at).localeCompare(x.answered_at ?? x.created_at));
        const how = (q: Q) => q.status === "dismissed" ? { label: T.setAside, cls: "q-how-dismissed" }
          : q.answer?.trim() === q.recommendation.trim() ? { label: T.usedRec, cls: "q-how-rec" }
          : (q.options ?? []).includes(q.answer ?? "") ? { label: T.choseOption, cls: "q-how-option" }
          : { label: T.ownAnswer, cls: "q-how-own" };
        const when = (q: Q) => new Date(q.answered_at ?? q.created_at).toLocaleString(tag, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
        return (
          <section className="q-group" data-testid="answered-questions">
            <h2>{T.yourAnswers(done.length)}</h2>
            <p className="small muted">{T.newestFirst}</p>
            <div className="q-answers">
              {sorted.map((q) => { const h = how(q); return (
                <details key={q.id} className="card q-answer" data-testid="answer">
                  <summary>
                    <span className="q-check" aria-label={T.answered}>{T.answeredMark}</span>
                    <span className="q-answer-q">{q.question}</span>
                    <span className="q-time">{when(q)}</span>
                  </summary>
                  <div className="q-answer-body">
                    <div className="q-answer-box">
                      <span className="q-answer-label">{T.answer}</span>
                      <p>{q.status === "dismissed" ? T.notRelevant : q.answer}</p>
                      <p className="small q-answer-meta">{T.answeredOn(new Date(q.answered_at ?? q.created_at).toLocaleString(tag, { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }))} · <span className={`q-how ${h.cls}`}>{h.label}</span></p>
                    </div>
                    {q.status !== "dismissed" && q.answer?.trim() !== q.recommendation.trim() && <p className="small"><strong>{T.hadRecommended}</strong> {q.recommendation}</p>}
                    {q.why && <p className="small"><strong>{T.whyMattered}</strong> {q.why}</p>}
                    {q.tasks?.title && <p className="small muted">{T.askedByStep(q.tasks.title)}</p>}
                  </div>
                </details>
              ); })}
            </div>
          </section>
        );
      })()}
    </main>
  );
}
