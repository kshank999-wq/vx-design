/**
 * Where the design stands and what is holding it up, worked out from the plan's steps and everything that can stop one:
 * results waiting for an OK, steps that couldn't finish, files to get, stage sign-offs, missing tools, run limits.
 * The design keeps going wherever it can (later steps start on checked results while an OK is pending), so this lists
 * what can continue now, what waits on other parts (and on which hold-up, at the root), and each hold-up with the
 * steps it holds up and what clears it. Pure: the page loads the rows and renders the result.
 */
import type { StatusWords } from "./status-words";

export interface StatusTask {
  id: string; key: string; title: string; discipline: string; board: string | null; status: string; position: number;
  stage: string | null; risk_level: string; blocker_reason: string | null; deferred_at: string | null; skipped_at: string | null;
  redo_pending: boolean | null;
}
export interface StatusInput {
  hasPlan: boolean;
  tasks: StatusTask[];
  deps: { task_id: string; depends_on_task_id: string }[];
  approvals: { task_id: string; reason: string; built_ahead: boolean | null }[];   // pending only
  files: { id: string; title: string; task_id: string | null }[];                   // open only
  questions: { id: string; question: string }[];                                     // open only
  run: { status: string; stop_reason: string | null; allowed_risk_levels: string[] | null; authorized_task_ids: string[] | null } | null;
  online: Set<string>;               // disciplines a design computer can do right now
  gates: { enabled: boolean; unlocked: Set<string>; blockers: Map<string, string[]> };
}

export type HoldKind = "decision" | "files" | "redesign" | "tools" | "limit" | "plan" | "onhold";
export interface Holdup { id: string; kind: HoldKind; title: string; detail: string | null; clear: string; holds: string[]; link: "runs" | "questions" | "todo" | "inputs" | "stages" | "plan" | "workspace" }
export interface StepLine { id: string; title: string; note: string | null }
export interface Area { name: string; done: StepLine[]; working: StepLine[]; awaiting: StepLine[]; canContinue: StepLine[]; waiting: StepLine[] }
export interface DesignStatus {
  total: number; done: number; working: number; awaiting: number; canContinue: number; waiting: number;
  running: boolean; holdups: Holdup[]; areas: Area[];
}

const RFQ = /\b(rfq|quotes?|quotations?|vendors?|suppliers?|contracts?|sourcing package|tender)\b/i;

export function designStatus(inp: StatusInput, T: StatusWords): DesignStatus {
  const empty: DesignStatus = { total: 0, done: 0, working: 0, awaiting: 0, canContinue: 0, waiting: 0, running: false, holdups: [], areas: [] };
  if (!inp.hasPlan) {
    return { ...empty, holdups: [{ id: "plan", kind: "plan", title: T.noPlan, detail: null, clear: T.noPlanClear, holds: [], link: "plan" }] };
  }
  const tasks = [...inp.tasks].sort((a, b) => a.position - b.position);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ups = new Map<string, string[]>(), downs = new Map<string, string[]>();
  for (const d of inp.deps) {
    if (!byId.has(d.task_id) || !byId.has(d.depends_on_task_id)) continue;
    ups.set(d.task_id, [...(ups.get(d.task_id) ?? []), d.depends_on_task_id]);
    downs.set(d.depends_on_task_id, [...(downs.get(d.depends_on_task_id) ?? []), d.task_id]);
  }
  const done = (t: StatusTask) => ["complete", "canceled", "superseded"].includes(t.status);
  const q = (t: StatusTask) => `“${t.title}”`;
  /** Every step after this one (transitively) that is not done yet, in plan order. */
  const heldBy = (ids: string[]) => {
    const seen = new Set<string>(); const stack = [...ids];
    while (stack.length) for (const d of downs.get(stack.pop()!) ?? []) if (!seen.has(d)) { seen.add(d); stack.push(d); }
    return tasks.filter((t) => seen.has(t.id) && !done(t)).map((t) => t.title);
  };
  const needsApproved = (t: StatusTask) => t.discipline === "manufacturing" && RFQ.test(`${t.key} ${t.title}`);
  const usable = (up: StatusTask, forTask: StatusTask) =>
    up.status === "complete" || (up.status === "awaiting_approval" && !up.redo_pending && !needsApproved(forTask));
  const approvalOf = new Map(inp.approvals.map((a) => [a.task_id, a]));
  const run = inp.run;
  const running = !!run && ["pending", "running"].includes(run.status);
  const inScope = (t: StatusTask) => !run || ((run.allowed_risk_levels ?? []).includes(t.risk_level)
    && (!run.authorized_task_ids || run.authorized_task_ids.includes(t.id)));
  const locked = (t: StatusTask) => inp.gates.enabled && !!t.stage && !inp.gates.unlocked.has(t.stage);

  const holdups: Holdup[] = [];
  const rootOf = new Map<string, string>();   // step id -> the hold-up title it is, when it is one
  const add = (h: Holdup, stepIds: string[] = []) => { holdups.push(h); for (const s of stepIds) rootOf.set(s, h.title); };

  // Steps that are hold-ups themselves.
  for (const t of tasks) {
    if (t.deferred_at && !done(t)) {
      add({ id: `hold-${t.id}`, kind: "onhold", title: T.onHold(q(t)), detail: null, clear: T.onHoldClear, holds: heldBy([t.id]), link: "runs" }, [t.id]);
      continue;
    }
    if (t.status === "awaiting_approval") {
      const a = approvalOf.get(t.id);
      if (a?.built_ahead) continue;   // approved together with the earlier step it was built on
      const waitsFor = (ups.get(t.id) ?? []).map((u) => byId.get(u)!).filter((u) => u.status !== "complete");
      // The stored reason says what it was built on; once that is approved the clause no longer applies.
      const reason = a?.reason ? (waitsFor.length ? a.reason : a.reason.replace(/;?\s*built ahead on .*$/s, "")) || null : null;
      add({ id: `ok-${t.id}`, kind: "decision", title: T.yourOk(q(t)), detail: reason,
            clear: waitsFor.length ? T.okAfter(waitsFor.map(q).join(", ")) : T.okClear, holds: heldBy([t.id]), link: "workspace" }, [t.id]);
    } else if (t.status === "failed") {
      add({ id: `fail-${t.id}`, kind: "redesign", title: T.couldntFinish(q(t)), detail: t.blocker_reason, clear: T.failedClear, holds: heldBy([t.id]), link: "runs" }, [t.id]);
    } else if (t.status === "blocked") {
      const interrupted = (t.blocker_reason ?? "").startsWith("interrupted");
      add({ id: `block-${t.id}`, kind: interrupted ? "tools" : "files", title: T.blocked(q(t)), detail: interrupted ? T.interrupted : t.blocker_reason,
            clear: interrupted ? T.interruptedClear : T.blockedClear, holds: heldBy([t.id]), link: "runs" }, [t.id]);
    }
  }

  // Steps that are up next: can they continue, and if not, why.
  const ready = tasks.filter((t) => t.status === "ready" && !t.deferred_at);
  const upsReady = (t: StatusTask) => (ups.get(t.id) ?? []).every((u) => usable(byId.get(u)!, t));
  const byStage = new Map<string, StatusTask[]>(), byTool = new Map<string, StatusTask[]>(), outOfScope: StatusTask[] = [];
  for (const t of ready) {
    if (!upsReady(t)) continue;
    if (locked(t)) byStage.set(t.stage!, [...(byStage.get(t.stage!) ?? []), t]);
    else if (!inScope(t)) outOfScope.push(t);
    else if (!inp.online.has(t.discipline)) byTool.set(t.discipline, [...(byTool.get(t.discipline) ?? []), t]);
  }
  for (const [stage, ts] of byStage) {
    const blockers = inp.gates.blockers.get(stage) ?? [];
    add({ id: `stage-${stage}`, kind: "decision", title: T.signOff(stage), detail: blockers.length ? blockers.join("; ") : null,
          clear: T.signOffClear(stage), holds: [...new Set([...ts.map((t) => t.title), ...heldBy(ts.map((t) => t.id))])], link: "stages" }, ts.map((t) => t.id));
  }
  for (const [disc, ts] of byTool) {
    add({ id: `tool-${disc}`, kind: "tools", title: T.noTool(T.work(disc)), detail: null, clear: T.noToolClear,
          holds: [...new Set([...ts.map((t) => t.title), ...heldBy(ts.map((t) => t.id))])], link: "runs" }, ts.map((t) => t.id));
  }
  if (outOfScope.length) {
    add({ id: "scope", kind: "plan", title: T.outOfScope(outOfScope.length), detail: outOfScope.map(q).join(", "), clear: T.outOfScopeClear,
          holds: [...new Set([...outOfScope.map((t) => t.title), ...heldBy(outOfScope.map((t) => t.id))])], link: "runs" }, outOfScope.map((t) => t.id));
  }

  // Files to get and questions to answer (questions never stop the work: the recommendation is followed meanwhile).
  for (const f of inp.files) {
    const step = f.task_id ? byId.get(f.task_id) : undefined;
    add({ id: `file-${f.id}`, kind: "files", title: f.title, detail: step ? T.askedBy(q(step)) : null, clear: T.fileClear,
          holds: step && !done(step) ? [step.title, ...heldBy([step.id])] : [], link: "todo" });
  }
  for (const qn of inp.questions) {
    add({ id: `q-${qn.id}`, kind: "decision", title: T.question(qn.question), detail: T.questionNote, clear: T.questionClear, holds: [], link: "questions" });
  }

  // The run: stopped at its limit, paused, or not going while there is work that could.
  const canGo = ready.filter((t) => upsReady(t) && !rootOf.has(t.id));
  if (run && run.status === "stopped" && /budget|limit|spend/i.test(run.stop_reason ?? "")) {
    add({ id: "limit", kind: "limit", title: T.limitReached, detail: null, clear: T.limitClear, holds: canGo.map((t) => t.title), link: "runs" });
  } else if (run?.status === "paused") {
    add({ id: "paused", kind: "plan", title: T.paused, detail: null, clear: T.pausedClear, holds: canGo.map((t) => t.title), link: "runs" });
  } else if (!running && canGo.length) {
    add({ id: "norun", kind: "plan", title: T.notRunning, detail: null, clear: T.notRunningClear, holds: canGo.map((t) => t.title), link: "runs" });
  }

  // What each waiting step waits for, down to the hold-ups at the root.
  const roots = (t: StatusTask, seen = new Set<string>()): string[] => {
    const out: string[] = [];
    for (const u of ups.get(t.id) ?? []) {
      const up = byId.get(u)!;
      if (usable(up, t) || seen.has(u)) continue;
      seen.add(u);
      if (rootOf.has(u)) out.push(rootOf.get(u)!);
      else if (["running", "validating"].includes(up.status)) out.push(T.beingWorkedOn(q(up)));
      else if (up.status === "awaiting_approval") out.push(T.yourOk(q(up)));
      else { const r = roots(up, seen); out.push(...(r.length ? r : [T.upNext(q(up))])); }
    }
    return [...new Set(out)];
  };

  const areas = new Map<string, Area & { first: number }>();
  const areaOf = (t: StatusTask) => {
    const name = T.work(t.discipline) + (t.board ? ` · ${t.board}` : "");
    if (!areas.has(name)) areas.set(name, { name, first: t.position, done: [], working: [], awaiting: [], canContinue: [], waiting: [] });
    return areas.get(name)!;
  };
  let nDone = 0, nWorking = 0, nAwaiting = 0, nCan = 0, nWaiting = 0;
  for (const t of tasks) {
    if (["canceled", "superseded"].includes(t.status)) continue;
    const a = areaOf(t);
    const line = (note: string | null = null): StepLine => ({ id: t.id, title: t.title, note });
    if (t.status === "complete") { a.done.push(line(t.skipped_at ? T.skipped : null)); nDone++; }
    else if (["running", "validating"].includes(t.status)) { a.working.push(line(t.redo_pending ? T.redoing : null)); nWorking++; }
    else if (t.status === "awaiting_approval") {
      const ahead = (ups.get(t.id) ?? []).map((u) => byId.get(u)!).filter((u) => u.status !== "complete");
      a.awaiting.push(line(ahead.length ? T.builtAhead(ahead.map(q).join(", ")) : null)); nAwaiting++;
    } else if (t.status === "ready" && !t.deferred_at && upsReady(t) && !rootOf.has(t.id)) {
      a.canContinue.push(line(running ? null : T.whenRunGoes)); nCan++;
    } else if (rootOf.has(t.id)) { a.waiting.push(line(rootOf.get(t.id)!)); nWaiting++; }
    else { const r = roots(t); a.waiting.push(line(r.length ? T.waitsFor(r.join("; ")) : null)); nWaiting++; }
  }

  const order: HoldKind[] = ["decision", "files", "redesign", "tools", "limit", "plan", "onhold"];
  holdups.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || y.holds.length - x.holds.length);
  return {
    total: nDone + nWorking + nAwaiting + nCan + nWaiting, done: nDone, working: nWorking, awaiting: nAwaiting, canContinue: nCan, waiting: nWaiting,
    running, holdups, areas: [...areas.values()].sort((a, b) => a.first - b.first).map(({ first: _f, ...a }) => a),
  };
}
