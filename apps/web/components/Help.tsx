import Link from "next/link";
import { HELP_TEXT, helpTopic, type HelpBlock } from "@/lib/help";

/** Help text with **bold** button names. */
export function HelpText({ text }: { text: string }) {
  return <>{text.split(/\*\*(.+?)\*\*/g).map((p, i) => (i % 2 ? <strong key={i}>{p}</strong> : p))}</>;
}

export function HelpBody({ blocks }: { blocks: HelpBlock[] }) {
  return <>{blocks.map((b, i) => typeof b === "string" ? <p key={i}><HelpText text={b} /></p>
    : "h" in b ? <h3 key={i}>{b.h}</h3>
    : "list" in b ? <ul key={i}>{b.list.map((x, k) => <li key={k}><HelpText text={x} /></li>)}</ul>
    : <ol key={i}>{b.steps.map((x, k) => <li key={k}><HelpText text={x} /></li>)}</ol>)}</>;
}

/**
 * A small "?" next to something that needs explaining: hovering or focusing it shows the topic's one-sentence summary,
 * and clicking it opens the full help page. Read-aloud skips it (the summary is read on the help page).
 */
export function HelpTip({ topic }: { topic: string }) {
  const t = helpTopic(topic);
  if (!t) return null;
  return (
    <span className="help-tip" data-noread data-testid={`help-tip-${topic}`}>
      <Link href={`/help/${t.id}`} aria-label={`Help: ${t.title}. ${t.summary}`} aria-describedby={`tip-${t.id}`}>?</Link>
      <span role="tooltip" id={`tip-${t.id}`}>{t.summary} <em>{HELP_TEXT.more} →</em></span>
    </span>
  );
}
