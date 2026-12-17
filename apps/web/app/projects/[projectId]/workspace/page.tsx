import { awaitingReply } from "@/lib/chat-awaiting";
import Link from "next/link";
import { StageBar } from "@/components/StageBar";
import { STAGES, STAGE_NAME, type StageRow } from "@/lib/stages";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { plainCheck, verdict } from "@/lib/plain-checks";
import { Banner } from "@/components/Banner";
import { SubmitButton } from "@/components/SubmitButton";
import { loadContext, type Citation } from "@/lib/assistant";
import { requireUser } from "@/lib/auth";
import { PlanChangeCard, type ChangeData } from "@/components/PlanChangeCard";
import { PlanProposals } from "@/components/PlanProposals";
import { DesignViewer } from "@/components/DesignViewer";
import { ScrollToBottom } from "@/components/ScrollToBottom";
import { proposalStates } from "@/lib/plan-proposals";
import { approvePassed, decideFromWorkspace, sendMessage } from "./actions";
import { PlainSummary } from "@/components/PlainSummary";
import { ReadAloud } from "@/components/VoiceTools";
import { ChatForm } from "@/components/ChatForm";
import { CostHint } from "@/components/CostHint";
import { costHistory, estimate } from "@/lib/cost-estimate";
import { type PlanChange } from "@vx/planning";
import { plainLog, TRY_NUMBER } from "@/lib/activity";
import { words } from "@/lib/words";
import { getLocale } from "@/lib/i18n";
import { workspaceWords } from "@/lib/workspace-words";
import { planWords } from "@/lib/plan-words";

export const maxDuration = 120;

const ICON: Record<string, string> = {
  complete: "✓", awaiting_approval: "!", running: "◐", validating: "◐", ready: "○", draft: "○",
  blocked: "✕", failed: "✕", canceled: "–", superseded: "–",
};

interface MessageData {
  model?: string; offline?: boolean; references?: string[]; suggested_requirement_change?: string | null; error?: boolean;
  citations?: Citation[]; suggested_plan_change?: PlanChange | null;
}

export default async function WorkspacePage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ view?: string; tab?: string; board?: string; error?: string; notice?: string }>;
}) {
  const locale = await getLocale();
  const { fileName, runState, stepState } = words(locale);
  const W = workspaceWords(locale);
  const stageName = planWords(locale).stage;
  const { projectId } = await params;
  const { view, tab, board: boardParam, error, notice } = await searchParams;
  const { supabase, userId } = await requireUser();
  const ctx = await loadContext(supabase, projectId);
  if (!ctx) notFound();
  const [{ data: me }, { data: messages }, { data: verification }, { data: openFaults }, { data: stageBoard }] = await Promise.all([
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("project_messages").select("id, author_kind, body, data, created_at").eq("project_id", projectId).order("id").limit(200),
    supabase.rpc("requirement_verification", { p_project_id: projectId }),
    supabase.from("faults").select("id").eq("project_id", projectId).in("status", ["open", "corrected"]),
    supabase.rpc("stage_status", { p_project: projectId }),
  ]);
  // Stage gates: the current stage and what stands before its sign-off.
  const board = (stageBoard ?? []) as StageRow[];
  const cur = board.find((x) => x.current);
  const signed = board.filter((x) => x.status === "signed_off").length;
  const stageStep = !cur ? "complete" : cur.blockers.length ? "awaiting_approval" : "running";
  // S6: build and validation, summarised from the verification matrix.
  const vm = (verification ?? []) as { status: string }[];
  const vVerified = vm.filter((x) => x.status === "verified").length, vFailing = vm.filter((x) => x.status === "failing").length;
  const vTested = vm.some((x) => x.status !== "no_procedure" && x.status !== "not_tested");
  const valStep = !vm.length || !vTested ? "draft" : vFailing || (openFaults ?? []).length ? "blocked" : vVerified === vm.length ? "complete" : "running";
  // What the design computer did lately, in plain sentences (staff only: clients see the checklist). Internal lines are
  // left out, and repeats of the same sentence for the same step are folded into one ("3 times").
  const role0 = me?.role ?? "viewer";
  const { data: rawActivity } = role0 === "client" ? { data: [] } : await supabase.from("execution_logs").select("id, level, message, created_at, executions(tasks(key, title))")
    .eq("project_id", projectId).neq("level", "debug").order("id", { ascending: false }).limit(150);
  const activity: { id: number; at: string; step: string; text: string; tone: string; times: number }[] = [];
  for (const l of rawActivity ?? []) {
    const p = plainLog(l.message, l.level, locale);
    if (!p) continue;
    const step = (l.executions as unknown as { tasks: { key: string; title: string } | null } | null)?.tasks?.title ?? "";
    const prev = activity.at(-1);
    const same = prev && prev.step === step && prev.text.replace(TRY_NUMBER, "") === p.text.replace(TRY_NUMBER, "");
    if (same) { prev.times++; continue; }
    if (activity.length >= 12) break;
    activity.push({ id: l.id, at: l.created_at, step, text: p.text, tone: p.tone, times: 1 });
  }
  const [{ data: recentRuns }, { data: plansAll }, { data: releases }, { data: reqStatus }] = await Promise.all([
    supabase.from("runs").select("id, status").eq("project_id", projectId).order("created_at", { ascending: false }).limit(10),
    supabase.from("plans").select("id, version, status").eq("project_id", projectId).order("version", { ascending: false }).limit(1),
    supabase.from("releases").select("id, status").eq("project_id", projectId).limit(5),
    supabase.from("requirements").select("status").eq("project_id", projectId),
  ]);
  // The run that is working, if any; otherwise the newest.
  const lastRun = (recentRuns ?? []).find((r) => ["pending", "running", "paused"].includes(r.status)) ?? recentRuns?.[0] ?? null;
  // VX Design's checks on each result waiting for approval (its latest attempt), shown in plain language.
  const waitIds = ctx.tasks.filter((t) => t.status === "awaiting_approval").map((t) => t.id);
  const { data: waitVals } = waitIds.length ? await supabase.from("validations").select("task_id, execution_id, kind, result, summary, created_at").in("task_id", waitIds).order("created_at", { ascending: false }) : { data: [] };
  // The steps that build on each waiting result: what approving it lets start.
  const { data: waitDeps } = waitIds.length ? await supabase.from("task_dependencies").select("task_id, depends_on_task_id").in("depends_on_task_id", waitIds) : { data: [] };
  const nextOf = (taskId: string) => (waitDeps ?? []).filter((d) => d.depends_on_task_id === taskId).map((d) => ctx.tasks.find((x) => x.id === d.task_id)?.title).filter(Boolean) as string[];
  const checksOf = (taskId: string) => {
    const rows = (waitVals ?? []).filter((v) => v.task_id === taskId);
    const exec = rows[0]?.execution_id;
    return rows.filter((v) => v.execution_id === exec);
  };
  // Questions only the owner can answer, raised by finished work; runs carry on with the recommendation meanwhile.
  const { data: questions } = await supabase.from("project_questions").select("id, question, why, recommendation, options, status, answer, answered_at, tasks(title)")
    .eq("project_id", projectId).order("created_at", { ascending: false }).limit(40);
  const openQs = (questions ?? []).filter((q) => q.status === "open");
  const answeredQs = (questions ?? []).filter((q) => q.status === "answered").slice(0, 8);
  const role = me?.role ?? "viewer";
  const canDraft = role === "owner" || role === "engineer";
  const chatCost = role !== "client" ? estimate(await costHistory(supabase, projectId), "chat") : null;
  // Plans already drafted from a chat message, so the button turns into a link.
  const proposals = await proposalStates(supabase, projectId, (messages ?? []) as { id: number; author_kind: string; created_at: string; data: unknown }[]);
  // The agent's newest message asks something the person has not answered yet: highlighted in the chat.
  const waiting = awaitingReply(messages ?? []);
  // The mock-ups and sketches given as inputs: they are the concept until concept rounds are made.
  const { data: mockups } = await supabase.from("project_references").select("ref_no, kind, title").eq("project_id", projectId)
    .in("kind", ["mockup", "sketch", "render", "photo", "drawing"]).order("ref_no");
  const canDecide = ["owner", "reviewer", "client"].includes(role);
  const approvalFor = new Map(ctx.approvals.map((a) => [a.task_id, a]));
  const outputsOf = (key: string) => ctx.outputs.filter((o) => o.task_key === key);
  const outputName = new Map(ctx.outputs.map((o) => [o.id, o.name]));
  const done = ctx.tasks.filter((t) => t.status === "complete").length;
  const live = ctx.tasks.some((t) => ["running", "validating", "ready"].includes(t.status))
    || ctx.concepts.rounds.some((r) => r.status === "queued" || r.status === "generating");
  const selected = view && ctx.outputs.find((o) => o.id === view);
  const showConcepts = view === "concepts";
  const c = ctx.concepts;
  const conceptsBusy = c.rounds.some((r) => r.status === "queued" || r.status === "generating");
  const conceptsReady = c.rounds.some((r) => r.status === "ready" || r.status === "partial");
  // The first checklist step: concept and design freeze (S1), ahead of the engineering plan.
  const conceptStep = c.freeze ? "complete" : conceptsBusy ? "running" : conceptsReady ? "awaiting_approval" : "draft";
  const href = (v?: string) => `/projects/${projectId}/workspace${v ? `?view=${v}` : ""}`;
  // Prefer the reports people read (power budget, fit report, BOM, DRC) over raw files when pointing at a task's result.
  const PREFERRED = ["power-budget", "fit-report", "sourced-bom", "fab-package", "drc-report", "kicad-project", "erc-report", "design", "brief"];
  const mainOutput = (key: string) => {
    const outs = outputsOf(key);
    return PREFERRED.map((p) => outs.find((o) => o.name.endsWith(`/${p}`))).find(Boolean) ?? outs[0];
  };

  return (
    <main className="workspace">
      <div className="ws-head">
        <p className="crumbs">{role === "client" ? <Link href="/projects">{W.projects}</Link> : <><Link href="/projects">{W.projects}</Link> / <Link href={`/projects/${projectId}`}>{ctx.project.name}</Link></>} /</p>
        <h1>{ctx.project.name} <span className="muted small">{W.workspace}</span></h1>
        {role !== "client" && (() => {
          const P = `/projects/${projectId}`;
          const reqs = reqStatus ?? [];
          const open = reqs.filter((r) => r.status === "extracted" || r.status === "ambiguous").length;
          const latest = plansAll?.[0];
          const waitingN = ctx.tasks.filter((t) => t.status === "awaiting_approval").length;
          const doneN = ctx.tasks.filter((t) => t.status === "complete").length;
          const runActive = !!lastRun && ["pending", "running", "paused"].includes(lastRun.status);
          const steps: { key: string; label: string; state: "done" | "now" | "you" | "todo"; detail: string; href: string }[] = [
            { key: "inputs", label: W.flow.inputs, state: reqs.length ? (open ? "you" : "done") : "now", detail: reqs.length ? (open ? W.reqsToConfirm(open) : W.reqs(reqs.length)) : W.addSpecs, href: `${P}/inputs` },
            { key: "concept", label: W.flow.concept, state: c.freeze ? "done" : "you", detail: c.freeze ? W.frozen(c.freeze.name) : (mockups ?? []).length ? W.mockupIsConcept(mockups![0]!.ref_no) : W.freezeIt, href: `/projects/${projectId}/workspace?tab=concepts` },
            { key: "plan", label: W.flow.plan, state: ctx.plan ? "done" : latest ? "you" : "todo", detail: ctx.plan ? W.inUse(ctx.plan.version) : latest ? W.waitingApprove(latest.version) : W.notMade, href: `${P}/plan` },
            { key: "design", label: W.flow.design, state: !ctx.tasks.length ? "todo" : doneN === ctx.tasks.length ? "done" : runActive ? "now" : "you", detail: ctx.tasks.length ? `${W.stepsDone(doneN, ctx.tasks.length)}${lastRun ? `, ${runState(lastRun.status).toLowerCase()}` : W.notStarted}` : W.afterPlan, href: lastRun ? `${P}/runs/${lastRun.id}` : `${P}/runs` },
            { key: "approvals", label: W.flow.approvals, state: waitingN || openQs.length ? "you" : "done", detail: [waitingN ? W.waitingN(waitingN) : "", openQs.length ? W.questionsN(openQs.length) : ""].filter(Boolean).join(", ") || W.noneWaiting, href: openQs.length && !waitingN ? `${P}/questions` : "#approvals" },
            { key: "release", label: W.flow.release, state: (releases ?? []).some((r) => r.status === "released") ? "done" : (releases ?? []).length ? "you" : "todo", detail: (releases ?? []).length ? W.factoryReady : W.atEnd, href: `${P}/releases` },
          ];
          return (
            <ol className="flow" data-testid="flow" aria-label={W.whereIs}>
              {steps.map((st, i) => (
                <li key={st.key} className={`flow-step flow-${st.state}`} data-state={st.state}>
                  <Link href={st.href}><span className="flow-n">{st.state === "done" ? "✓" : i + 1}</span>
                    <span><span className="flow-label">{st.label}</span><small>{st.state === "you" ? W.yourTurn : st.state === "now" ? W.workingPrefix : ""}{st.detail}</small></span></Link>
                </li>
              ))}
            </ol>
          );
        })()}
        <p className="small no-print"><Link href={`/projects/${projectId}/status`} data-testid="holdups-link">{W.holdups}</Link></p>
        {role !== "client" && <StageBar supabase={supabase} projectId={projectId} />}
        <Banner error={error} notice={notice} />
      </div>

      <section className="ws-chat card panel" aria-label={W.chat}>
        <h2 className="panel-head">{W.agent}</h2>
        <ol className="chat" data-testid="chat">
          {(messages ?? []).map((m) => {
            const d = (m.data ?? {}) as MessageData;
            return (
              <li key={m.id} className={`msg msg-${m.author_kind}${waiting?.id === m.id ? " msg-awaiting" : ""}`} title={m.author_kind === "assistant" && d.model ? W.answeredBy(d.model) : undefined}>
                {waiting?.id === m.id && <div className="msg-awaiting-label" data-testid="chat-awaiting" title={W.awaitingTitle}>❓ {W.awaiting}</div>}
                <div className="msg-body">{m.body}</div>
                {d.suggested_requirement_change && (
                  <div className="small warn-text">{W.suggestedReq}{d.suggested_requirement_change}</div>
                )}
                {m.author_kind === "assistant" && <PlanChangeCard projectId={projectId} messageId={m.id} data={d as ChangeData} state={proposals[String(m.id)] ?? null} canDraft={!!canDraft} locale={locale} />}
                {!!d.references?.length && (
                  <div className="small">{d.references.filter((r) => outputName.has(r)).map((r) => (
                    <Link key={r} href={href(r)} className="ref">{fileName(outputName.get(r)!)}</Link>
                  ))}</div>
                )}
                {!!d.citations?.length && (
                  <ul className="small cites" data-testid="citations">{d.citations.map((c) => (
                    <li key={c.ref}>[{c.ref}] {c.source_id ? <Link href={`/knowledge/sources/${c.source_id}`}>{c.text}</Link> : c.text}
                      {c.url && <> · <a href={c.url} target="_blank" rel="noreferrer">{W.official}</a></>}</li>
                  ))}</ul>
                )}
                {m.author_kind === "assistant" && <div className="msg-tools"><ReadAloud text={m.body} /></div>}
                
              </li>
            );
          })}
          {!messages?.length && <li className="muted small">{W.askAbout}</li>}
          <ScrollToBottom count={(messages ?? []).length} />
        </ol>
        <ChatForm projectId={projectId} locale={locale} action={sendMessage.bind(null, projectId, selected ? selected.id : null)} />
        <CostHint e={chatCost} what={W.eachQuestion} />
      </section>

      <section className="ws-view card panel" aria-label={W.viewer}>
        <h2 className="panel-head panel-head-blue">{W.seeDesign}</h2>
        {role !== "client" && <PlanProposals supabase={supabase} projectId={projectId} canDraft={!!canDraft} />}
        {selected ? (
          <>
            <div className="row spread">
              <Link href={href()}>{W.back}</Link>
              <Link href={`/projects/${projectId}/artifacts/${selected.id}`} target="_blank">{W.newTab}</Link>
            </div>
            <iframe className="ws-frame" src={`/projects/${projectId}/artifacts/${selected.id}?embed=1`} title={selected.name} data-testid="viewer" />
          </>
        ) : (
          <DesignViewer supabase={supabase} projectId={projectId} base={`/projects/${projectId}/workspace`}
            tab={(["files", "schematic", "layout", "3d", "concepts"] as const).find((t) => t === (showConcepts ? "concepts" : tab)) ?? "3d"} board={boardParam} />
        )}
      </section>

      <aside className="ws-checklist card panel" aria-label={W.checklist} data-testid="checklist">
        <div className="row spread panel-head"><h2>{W.activity}</h2>{live && <><AutoRefresh intervalMs={4000} quiet />
          <span className="ws-live" data-testid="ws-live"><span className="live-strip-dot" aria-hidden="true" />{ctx.tasks.some((t) => ["running", "validating"].includes(t.status)) ? W.working : W.live}</span></>}</div>
        {(() => {
          // The next steps of the plan, in order: what the run does next.
          const next = ctx.tasks.filter((t) => ["running", "validating", "ready", "failed", "awaiting_approval"].includes(t.status)).slice(0, 5);
          return next.length > 0 && (<div className="next-steps-box">
            <h3 className="small">{W.nextSteps} <span className="muted">{W.inPlanOrder}</span></h3>
            <ol className="next-steps small" data-testid="next-steps">{next.map((t) => (
              <li key={t.id}><strong>{t.title}</strong> <span className="muted">· {t.status === "running" || t.status === "validating" ? W.workingNow : t.status === "awaiting_approval" ? W.waitingOk : t.status === "failed" ? W.couldNot : W.upNext}</span></li>))}</ol>
          </div>);
        })()}
        {(() => {
          const now = ctx.tasks.filter((t) => ["running", "validating"].includes(t.status));
          const wait = ctx.tasks.filter((t) => t.status === "awaiting_approval");
          const ago = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? W.now : m < 60 ? W.minAgo(m) : W.hAgo(Math.round(m / 60)); };
          return (
            <>
              {openQs.length > 0 && (
                <div className="ws-questions" id="questions" data-testid="ws-questions">
                  <p className="ws-approvals-head">{W.questionsForYou(openQs.length)}</p>
                  <p className="small">{W.noWait}</p>
                  <ul className="q-titles">{openQs.slice(0, 4).map((q) => <li key={q.id}>{q.question}</li>)}</ul>
                  {openQs.length > 4 && <p className="small muted">{W.andMore(openQs.length - 4)}</p>}
                  <Link className="btn" href={`/projects/${projectId}/questions`} data-testid="answer-questions">{W.answerQs}</Link>
                </div>
              )}
              {wait.length > 0 && (
                <div className="ws-approvals" id="approvals" data-testid="ws-approvals">
                  <p className="ws-approvals-head">{W.resultsReady(wait.length)}</p>
                  <p className="small">{W.checkedEach}</p>
                  {canDecide && wait.some((t) => verdict(checksOf(t.id), locale).verdict !== "attention") && (
                    <form action={approvePassed.bind(null, projectId)} className="row tight" style={{ margin: "6px 0 10px" }}>
                      <SubmitButton pendingText={W.approving}>{W.approveAll(wait.filter((t) => verdict(checksOf(t.id), locale).verdict !== "attention").length)}</SubmitButton>
                    </form>
                  )}
                  {wait.map((t) => {
                    const a = approvalFor.get(t.id);
                    const o = mainOutput(t.key);
                    const checks = checksOf(t.id);
                    const v = verdict(checks, locale);
                    return (
                      <div key={t.id} className="ws-approval" data-testid="approval-stop">
                        <div><strong>{t.title}</strong></div>
                        <PlainSummary text={t.plain_summary} />
                        <div className={`verdict verdict-${v.verdict}`} data-testid="verdict">{v.verdict === "passed" || v.verdict === "notes" ? "✓ " : v.verdict === "attention" ? "! " : ""}{v.label}</div>
                        {checks.length > 0 && <ul className="plain-checks">{checks.map((c, i) => { const p = plainCheck(c, locale); return <li key={i} className={`pc-${p.level}`}>{p.level === "pass" ? "✓" : p.level === "note" ? "•" : "✕"} {p.text}</li>; })}</ul>}
                        <details className="small"><summary>{W.technical}</summary>
                          {a && <p>{a.reason}</p>}
                          <ul>{checks.map((c, i) => <li key={i}>{c.result}: {c.summary}</li>)}</ul>
                          {o && <p><Link href={href(o.id)}>{W.openResult}</Link></p>}
                        </details>
                        {canDecide ? (
                          <form className="stack" action={decideFromWorkspace.bind(null, projectId, t.id, true)}>
                            <ul className="small decide-effects" data-testid="decide-effects">
                              <li><strong>{W.approveLabel}</strong>{W.approveKept}{nextOf(t.id).length ? W.approveNext(nextOf(t.id).length, nextOf(t.id).join(", ")) : ""}.</li>
                              <li><strong>{W.sendBackLabel}</strong>{W.sendBackText}</li>
                            </ul>
                            <textarea name="note" rows={2} placeholder={W.notePlaceholder} aria-label={W.noteFor(t.title)} />
                            <div className="row tight">
                              <SubmitButton pendingText={W.approving}>{W.approve}</SubmitButton>
                              <SubmitButton variant="danger" formAction={decideFromWorkspace.bind(null, projectId, t.id, false)} pendingText={W.sendingBack}>{W.sendBack}</SubmitButton>
                            </div>
                          </form>
                        ) : <div className="small muted">{W.waitingOwner}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
              {now.length > 0 && <div className="ws-now" data-testid="ws-now"><strong>{W.workingOn}</strong> {now.map((t) => t.title).join(", ")}</div>}
              {answeredQs.length > 0 && (
                <details className="ws-log" data-testid="answered-questions">
                  <summary>{W.yourAnswers(answeredQs.length)}</summary>
                  <ol>{answeredQs.map((q) => <li key={q.id}><span className="small">{q.question}</span> → <strong className="small">{q.answer}</strong></li>)}</ol>
                </details>
              )}
              {activity.length > 0 && (
                <details className="ws-log" open data-testid="ws-log">
                  <summary>{W.didLately}</summary>
                  <ol>{activity.map((l) => (
                    <li key={l.id} className={`act act-${l.tone}`}><span className="muted small">{ago(l.at)}</span>{" "}
                      {l.step && <strong className="small">{l.step}: </strong>}{l.text}{l.times > 1 && <span className="muted small">{W.times(l.times)}</span>}</li>))}</ol>
                  <p className="small muted"><Link href={lastRun ? `/projects/${projectId}/runs/${lastRun.id}` : `/projects/${projectId}/runs`}>{W.seeRun}</Link></p>
                </details>
              )}
            </>
          );
        })()}
        <ol className="checklist">
          <li className={`check check-${stageStep}`} data-status={stageStep} data-testid="stage-step">
            <span className="check-icon" aria-hidden>{ICON[stageStep]}</span>
            <div>
              <div><Link href={`/projects/${projectId}/stages`}>{cur ? W.stageLine(cur.stage, stageName[cur.stage] ?? STAGE_NAME[cur.stage]) : W.allSigned}</Link></div>
              {cur?.stage === "S0" && <div className="small"><Link href={`/projects/${projectId}/wizard`} data-testid="wizard-link">{W.wizard}</Link></div>}
              <div className="small muted">{W.signedOf(signed)}{cur ? (cur.blockers.length ? W.thingsToDo(cur.blockers.length) : W.readySign) : ""}</div>
            </div>
          </li>
          <li className={`check check-${conceptStep}`} data-status={conceptStep} data-testid="concept-step">
            <span className="check-icon" aria-hidden>{ICON[conceptStep]}</span>
            <div>
              <div><Link href={`/projects/${projectId}/workspace?tab=concepts`}>{W.conceptFreeze}</Link></div>
              <div className="small muted">{c.freeze ? W.frozenCap(c.freeze.name) : conceptsBusy ? W.generating : conceptsReady ? W.chooseFreeze : W.notStartedCap}</div>
            </div>
          </li>
          {STAGES.map((stage) => {
            const ts = ctx.tasks.filter((t) => t.stage === stage);
            if (!ts.length) return null;
            const done = ts.filter((t) => t.status === "complete").length;
            const active = ts.some((t) => t.status !== "complete");
            return (
              <li key={stage} className="check-stage" data-stage={stage}>
                <details open={active}>
                  <summary><span className="stage-code">{stage}</span> {stageName[stage] ?? STAGE_NAME[stage]} <span className="muted small">{done}/{ts.length}</span></summary>
                  <ol className="checklist">
                  {ts.map((t) => {
            const a = approvalFor.get(t.id);
            const o = mainOutput(t.key);
            return (
              <li key={t.id} className={`check check-${t.status}`} data-status={t.status}>
                <span className="check-icon" aria-hidden>{ICON[t.status] ?? "○"}</span>
                <div>
                  <div>{o ? <Link href={href(o.id)}>{t.title}</Link> : t.title}</div>
                  <div className="small muted">{stepState(t.status)}</div>
                  {a && <div className="small"><a href="#approvals"><strong>{W.waitingYourOk}</strong>{W.seeTop}</a></div>}
                  {!a && t.status === "complete" && t.plain_summary && <PlainSummary text={t.plain_summary} href={o ? href(o.id) : null} />}
                </div>
              </li>
            );
          })}
                  </ol>
                </details>
              </li>
            );
          })}
          {!ctx.tasks.length && <li className="muted small">{W.stepsAppear}</li>}
          <li className={`check check-${valStep}`} data-status={valStep} data-testid="validation-step">
            <span className="check-icon" aria-hidden>{ICON[valStep]}</span>
            <div>
              <div><Link href={`/projects/${projectId}/validation`}>{W.buildValidation}</Link></div>
              <div className="small muted">{!vTested ? W.noTests
                : `${W.proven(vVerified, vm.length)}${vFailing ? W.failing(vFailing) : ""}${(openFaults ?? []).length ? W.faults((openFaults ?? []).length) : ""}`}</div>
            </div>
          </li>
        </ol>
      </aside>
    </main>
  );
}
