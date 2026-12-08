import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import type { ProposalState } from "@/lib/plan-proposals";
import type { Locale } from "@/lib/locale";
import { DictateButton, ReadAloud } from "@/components/VoiceTools";
import { PlanChangeCard, type ChangeData } from "@/components/PlanChangeCard";
import { runWords } from "@/lib/run-words";

export interface RunChatStep { id: string; key: string; title: string; why: string }
interface Msg { id: number; author_kind: string; body: string; data?: unknown }

/** The run page's chat: ask the design agent, or give a step guidance for its next attempt. */
export function RunChat({ projectId, steps, messages, selected, action, canWrite, proposals = {}, canDraft = false, locale = "en" }: {
  projectId: string; steps: RunChatStep[]; messages: Msg[]; selected: string | null;
  action: (form: FormData) => void | Promise<void>; canWrite: boolean; proposals?: Record<string, ProposalState>; canDraft?: boolean; locale?: Locale;
}) {
  const R = runWords(locale);
  return (
    <aside className="card run-chat" id="run-chat" data-testid="run-chat" aria-label={R.chatLabel}>
      <h2>{R.chatTitle}</h2>
      <p className="small muted">{R.chatIntro[0]}<strong>{R.chatIntro[1]}</strong>{R.chatIntro[2]}</p>
      <ol className="chat run-chat-log">
        {[...messages].reverse().map((m) => (
          <li key={m.id} className={`msg msg-${m.author_kind}`}>
            <div className="msg-body">{m.body}</div>
            {m.author_kind === "assistant" && <div className="msg-tools"><ReadAloud text={m.body} /></div>}
            {m.author_kind === "assistant" && !!m.data && <PlanChangeCard projectId={projectId} messageId={m.id} data={m.data as ChangeData} state={proposals[String(m.id)] ?? null} canDraft={canDraft} locale={locale} />}
          </li>
        ))}
        {!messages.length && <li className="muted small">{R.noMessages}</li>}
      </ol>
      {canWrite ? (
        <form className="stack" action={action}>
          <label className="small">{R.about}
            <select name="task" defaultValue={steps.find((s) => s.key === selected)?.id ?? ""} data-testid="run-chat-step">
              <option value="">{R.general}</option>
              {steps.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.why})</option>)}
            </select>
          </label>
          <textarea id="run-chat-message" name="message" rows={4} required maxLength={4000}
            placeholder={selected ? R.stepPlaceholder : R.askPlaceholder}
            aria-label={R.messageLabel} />
          <div className="row tight wrap">
            <SubmitButton pendingText={R.sending}>{R.send}</SubmitButton>
            <DictateButton target="run-chat-message" />
          </div>
        </form>
      ) : <p className="small muted">{R.membersOnly}</p>}
      <p className="small"><Link href={`/projects/${projectId}/workspace`}>{R.fullChat}</Link></p>
    </aside>
  );
}
