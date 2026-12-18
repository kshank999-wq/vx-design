"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ProposalState } from "@/lib/plan-proposals";
import type { Locale } from "@/lib/locale";
import { workspaceWords } from "@/lib/workspace-words";
import { ScrollToBottom } from "@/components/ScrollToBottom";
import { useEffect, useState } from "react";
import { ChatForm } from "@/components/ChatForm";
import { ReadAloud } from "@/components/VoiceTools";
import { PlanChangeCard, type ChangeData } from "@/components/PlanChangeCard";
import { awaitingReply } from "@/lib/chat-awaiting";

interface Msg { id: number; author_kind: string; body: string; data?: unknown }

/**
 * The design agent's chat, on the left of every screen: the same conversation everywhere (the project being viewed, or
 * the last one opened when the page is outside a project), so a question can be asked, or the work steered, from any
 * page (the workspace included: it has no chat of its own). It can be folded to a narrow strip; that choice is remembered
 * in this browser.
 */
export function ChatDock({ projectId, projectName, messages, action, proposals = {}, canDraft = false, locale = "en" }: {
  projectId: string; projectName: string; messages: Msg[]; action: (form: FormData) => void | Promise<void>;
  proposals?: Record<string, ProposalState>; canDraft?: boolean; locale?: Locale;
}) {
  const path = usePathname();
  const router = useRouter();
  const W = workspaceWords(locale);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("vx-chat-side");
      setOpen(saved ? saved === "open" : window.innerWidth > 900);
    } catch { /* storage blocked */ }
  }, []);
  // Moving to another project's page: show that project's chat (the layout around every page is not redrawn on its own).
  const inPath = /^\/projects\/([0-9a-f-]{36})(\/|$)/.exec(path)?.[1];
  useEffect(() => { if (inPath && inPath !== projectId) router.refresh(); }, [inPath, projectId, router]);
  const toggle = () => setOpen((o) => { try { localStorage.setItem("vx-chat-side", o ? "closed" : "open"); } catch { /* storage blocked */ } return !o; });
  // The agent asked something and the person has not answered yet: highlighted here, and on the folded strip.
  const waiting = awaitingReply(messages);
  if (!open) return (
    <aside className="chat-side folded" data-testid="chat-dock" aria-label={W.dockLabel}>
      <button type="button" className={`btn chat-side-unfold${waiting ? " awaiting" : ""}`} onClick={toggle} data-testid="chat-dock-open" title={waiting ? W.awaitingTitle : W.askAgent}>💬<span>{waiting ? W.awaiting : W.askAgent}</span>
        {waiting && <span className="chat-awaiting-dot" data-testid="chat-dock-awaiting" aria-label={W.awaiting} />}</button>
    </aside>
  );
  return (
    <aside className="chat-side" data-testid="chat-dock" aria-label={W.dockLabel}>
      <div className="row spread"><strong>{W.agent}</strong>
        <span className="row tight"><button type="button" className="btn btn-secondary" onClick={toggle} aria-label={W.closeChat} title={W.closeChat}>«</button></span></div>
      <p className="small muted chat-side-project">
        {inPath === projectId ? projectName : <Link href={`/projects/${projectId}`}>{projectName}</Link>}
      </p>
      <ol className="chat chat-side-log">
        {[...messages].reverse().map((m) => (
          <li key={m.id} className={`msg msg-${m.author_kind}${waiting?.id === m.id ? " msg-awaiting" : ""}`}>
            {waiting?.id === m.id && <div className="msg-awaiting-label" data-testid="chat-awaiting" title={W.awaitingTitle}>❓ {W.awaiting}</div>}
            <div className="msg-body">{m.body.replace(/^\[about question [0-9a-f-]{36}\]\s*/, "")}</div>
            {m.author_kind === "assistant" && !!(m.data as { citations?: unknown[] } | undefined)?.citations?.length && (
              <ul className="small cites">{((m.data as { citations: { ref: string; text: string; url?: string | null; source_id?: string | null }[] }).citations).map((c) => (
                <li key={c.ref}>[{c.ref}] {c.source_id ? <Link href={`/knowledge/sources/${c.source_id}`}>{c.text}</Link> : c.text}
                  {c.url && <> · <a href={c.url} target="_blank" rel="noreferrer">{W.official}</a></>}</li>))}</ul>)}
            {m.author_kind === "assistant" && <div className="msg-tools"><ReadAloud text={m.body} /></div>}
            {m.author_kind === "assistant" && !!m.data && <PlanChangeCard projectId={projectId} messageId={m.id} data={m.data as ChangeData} state={proposals[String(m.id)] ?? null} canDraft={canDraft} locale={locale} />}
          </li>))}
        {!messages.length && <li className="muted small">{W.noMessages}</li>}
        <ScrollToBottom count={messages.length} />
      </ol>
      <p className="small muted">{W.dockIntro}</p>
      <ChatForm projectId={projectId} action={action} locale={locale} />
    </aside>
  );
}
