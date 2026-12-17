/**
 * Whether the design agent's chat is waiting for the person: its newest message is the agent's and asks something
 * (a line or sentence ending in a question mark, links and code left out). Answering it, or any newer message from
 * the person, clears it.
 */
export function awaitingReply<M extends { id: number; author_kind: string; body: string }>(messages: M[]): M | null {
  if (!messages.length) return null;
  const newest = messages.reduce((a, b) => (b.id > a.id ? b : a));
  if (newest.author_kind !== "assistant") return null;
  return asksSomething(newest.body) ? newest : null;
}

export function asksSomething(body: string): boolean {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  return /\?["'”’)\]*_]*(\s|$)/.test(text);
}
