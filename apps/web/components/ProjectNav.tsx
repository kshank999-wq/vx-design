"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/locale";
import { navWords, type NavWords } from "@/lib/nav-words";

export interface NavGroup { label: string; items: { href: string; label: string }[] }

/**
 * The project's menu on every project page: Overview, Inputs and Workspace, then the Define, Design, Make and Prove
 * groups as drop-downs. The current page and its group are highlighted; a drop-down closes when another opens or after
 * a click outside it.
 */
export function ProjectNav({ base, name, groups, locale = "en" }: { base: string; name: string; groups: NavGroup[]; locale?: Locale }) {
  const T = navWords(locale);
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);
  const here = (href: string) => (href === base ? path === base : path === href || path.startsWith(`${href}/`));
  useEffect(() => {
    const close = (e: MouseEvent) => {
      for (const d of ref.current?.querySelectorAll("details[open]") ?? []) if (!d.contains(e.target as Node)) d.removeAttribute("open");
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  useEffect(() => { for (const d of ref.current?.querySelectorAll("details[open]") ?? []) d.removeAttribute("open"); }, [path]);
  // Live numbers on the menu items, fetched every 20 s on every project page (and whenever the live strip fetches).
  const [badges, setBadges] = useState<Badges | null>(null);
  const prev = useRef<Badges | null>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string; href: string }[]>([]);
  useEffect(() => {
    let stop = false;
    const apply = (b: Badges | null) => {
      if (!b || stop) return;
      // Something new that needs the person: a toast on the page and, if allowed, a desktop notification.
      const news = alerts(prev.current, b, base, T);
      prev.current = b;
      setBadges(b);
      if (news.length) {
        setToasts((t) => [...t, ...news.map((n, i) => ({ id: Date.now() + i, ...n }))].slice(-4));
        try {
          if ("Notification" in window && Notification.permission === "granted" && document.visibilityState !== "visible") {
            for (const n of news) new Notification(`VX Design: ${name}`, { body: n.text, tag: n.text });
          }
        } catch { /* not available */ }
      }
    };
    const tick = async () => {
      try { const r = await fetch(`${base.replace("/projects/", "/api/projects/")}/live`, { cache: "no-store" }); if (r.ok) apply((await r.json()).badges ?? null); } catch { /* next tick */ }
    };
    const on = (e: Event) => apply((e as CustomEvent).detail?.badges ?? null);
    window.addEventListener("vx-live", on);
    tick();
    const t = setInterval(tick, 20000);
    return () => { stop = true; clearInterval(t); window.removeEventListener("vx-live", on); };
  }, [base, name]);
  const [canNotify, setCanNotify] = useState(false);
  useEffect(() => { try { setCanNotify("Notification" in window && Notification.permission === "default"); } catch { /* none */ } }, []);
  // In the order people work: what we are making, the plan, the decisions it needs, the work, the results, the cost.
  const top = ([["overview", ""], ["inputs", "/inputs"], ["plan", "/plan"], ["questions", "/questions"], ["todo", "/todo"], ["status", "/status"], ["runs", "/runs"], ["workspace", "/workspace"], ["usage", "/usage"]] as const)
    .map(([key, path]) => ({ key, href: `${base}${path}`, label: T.tabs[key] }));
  return (
    <nav className="project-nav" aria-label={T.label} ref={ref} data-testid="project-nav">
      <Link href={base} className="pn-name" title={name}>{name}</Link>
      <span className="pn-sep" />
      {top.map((t) => <Link key={t.href} href={t.href} className="pn-item" aria-current={here(t.href) ? "page" : undefined}>{t.label}
        {t.key === "plan" && badges?.plan && (
          <span className="pn-badges" data-testid="plan-badge"><span className="pn-badge pn-badge-wait" title={T.planBadgeTitle(badges.plan.name ?? `v${badges.plan.version}`, badges.plan.state === "submit")}>
            {T.planBadge(badges.plan.name ?? `v${badges.plan.version}`, badges.plan.state === "submit")}</span></span>)}
        {t.key === "workspace" && !!badges?.chat && (
          <span className="pn-badges" data-testid="chat-badge"><span className="pn-badge pn-badge-wait" title={T.chatWaitingTitle}>{T.chatWaiting}</span></span>)}
        {t.key === "workspace" && !badges?.chat && (badges?.proposals ?? 0) > 0 && (
          <span className="pn-badges" data-testid="proposals-badge"><span className="pn-badge pn-badge-wait" title={T.proposalsTitle}>{T.proposals(badges!.proposals!)}</span></span>)}
        {t.key === "todo" && (badges?.todos ?? 0) > 0 && (
          <span className="pn-badges" data-testid="todo-badge"><span className="pn-badge pn-badge-wait" title={T.todosTitle(badges!.todos!)}>{badges!.todos}</span></span>)}
        {t.key === "questions" && (badges?.questions ?? 0) > 0 && (
          <span className="pn-badges" data-testid="questions-badge"><span className="pn-badge pn-badge-wait" title={T.questionsTitle(badges!.questions!)}>{badges!.questions}</span></span>)}
        {t.key === "runs" && badges && (badges.running > 0 || badges.problems > 0 || (badges.waiting ?? 0) > 0 || badges.active_runs > 0 || !!badges.stopped) && (
          <span className="pn-badges" data-testid="runs-badges">
            {badges.active_runs > (badges.paused_runs ?? 0) && <span className="pn-badge pn-badge-ok" title={T.runningTitle(badges.active_runs - (badges.paused_runs ?? 0), badges.running)}>{T.running(badges.active_runs - (badges.paused_runs ?? 0))}</span>}
            {(badges.paused_runs ?? 0) > 0 && <span className="pn-badge pn-badge-wait" title={T.pausedTitle}>{T.paused(badges.paused_runs ?? 0)}</span>}
            {(badges.waiting ?? 0) > 0 && <span className="pn-badge pn-badge-wait" title={T.toApproveTitle(badges.waiting ?? 0)}>{T.toApprove(badges.waiting ?? 0)}</span>}
            {badges.problems > 0 && <span className="pn-badge pn-badge-bad" title={T.problemsTitle(badges.problems)}>{T.problems(badges.problems)}</span>}
            {!!badges.stopped && badges.active_runs === 0 && <span className="pn-badge pn-badge-bad" title={badges.stopped.reason ?? T.stoppedTitle}>{T.stopped}</span>}
          </span>)}
      </Link>)}
      {canNotify && <button type="button" className="btn-link small pn-notify" onClick={async () => { try { await Notification.requestPermission(); } catch { /* none */ } setCanNotify(false); }}
        title={T.alertsTitle}>{T.alerts}</button>}
      {toasts.length > 0 && (
        <div className="toasts" role="status" aria-live="polite" data-testid="toasts">{toasts.map((t) => (
          <div key={t.id} className="toast"><Link href={t.href} onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>{t.text}</Link>
            <button type="button" aria-label={T.dismiss} onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>×</button></div>))}</div>
      )}
      {groups.map((g) => {
        const active = g.items.some((i) => here(i.href));
        return (
          <details key={g.label} className={`pn-group${active ? " active" : ""}`}>
            <summary className="pn-item">{g.label}{active && <span className="pn-current">: {g.items.find((i) => here(i.href))!.label}</span>}</summary>
            <div className="pn-menu">{g.items.map((i) => <Link key={i.href} href={i.href} aria-current={here(i.href) ? "page" : undefined}>{i.label}</Link>)}</div>
          </details>
        );
      })}
    </nav>
  );
}

interface Badges {
  active_runs: number; running: number; problems: number; waiting?: number; paused_runs?: number;
  questions?: number; todos?: number; proposals?: number; chat?: { id: number } | null; plan?: { id: string; version: number; name?: string; state: "submit" | "approve" } | null;
  stopped?: { id: string; reason: string | null } | null;
}

/** What changed since the last look that a person should act on. Nothing on the first look (the badges show that). */
function alerts(before: Badges | null, now: Badges, base: string, T: NavWords): { text: string; href: string }[] {
  if (!before) return [];
  const out: { text: string; href: string }[] = [];
  if (now.stopped && now.stopped.id !== before.stopped?.id) out.push({ text: T.aRunStopped(now.stopped.reason), href: `${base}/runs/${now.stopped.id}` });
  if (now.problems > before.problems) out.push({ text: T.newProblems(now.problems - before.problems), href: `${base}/runs` });
  if ((now.waiting ?? 0) > (before.waiting ?? 0)) out.push({ text: T.newWaiting((now.waiting ?? 0) - (before.waiting ?? 0)), href: `${base}/runs` });
  if ((now.questions ?? 0) > (before.questions ?? 0)) out.push({ text: T.newQuestions((now.questions ?? 0) - (before.questions ?? 0)), href: `${base}/questions` });
  if ((now.todos ?? 0) > (before.todos ?? 0)) out.push({ text: T.newTodos((now.todos ?? 0) - (before.todos ?? 0)), href: `${base}/todo` });
  if (now.chat && now.chat.id !== before.chat?.id) out.push({ text: T.newChatQuestion, href: `${base}/workspace` });
  if ((now.proposals ?? 0) > (before.proposals ?? 0)) out.push({ text: T.newProposal, href: `${base}/workspace#plan-updates` });
  if (now.plan && now.plan.id !== before.plan?.id) out.push({ text: T.planNeedsYou(now.plan.name ?? `v${now.plan.version}`, now.plan.state === "submit"), href: `${base}/plan` });
  if ((now.paused_runs ?? 0) > (before.paused_runs ?? 0)) out.push({ text: T.runPaused, href: `${base}/runs` });
  return out;
}
