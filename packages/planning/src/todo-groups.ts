/**
 * The To do list asks for each part once. Different steps of a run often ask for the same part's files in their own words
 * ("the camera module's drawing", "the 2D drawing for the first-choice rear camera module") or under another spelling of
 * the part number (ESP32-C6-WROOM-1(U), ESP32-C6-WROOM-1/1U, ESP32-C6-WROOM-1U-N4). Those requests are put in one group,
 * shown as one card and closed together.
 */

/** A part number reduced to letters and digits, without ordering codes in brackets or a "/variant" tail. */
export function partKey(mpn: string): string {
  return mpn.split("/")[0]!.replace(/\([^)]*\)/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Two part keys name the same part: equal, or one is the other plus a short orderable suffix (…-1 and …-1U-N4). */
export function samePart(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= 5 && l.startsWith(s) && s.length / l.length >= 0.75;
}

const FILE_WORDS = new Set(["get", "the", "a", "an", "and", "or", "for", "of", "to", "manufacturer", "manufacturers", "full", "datasheet", "datasheets",
  "3d", "step", "model", "models", "file", "files", "mechanical", "drawing", "drawings", "2d", "safety", "certificate", "certificates", "s",
  "first-choice", "chosen", "choose", "chose", "you", "your", "have", "plan", "planned", "use", "will", "buy", "picked", "exact", "maker", "supplier",
  "that", "this", "it", "its", "is", "be", "on", "in", "with", "by", "at", "as", "real", "part", "parts"]);

/** A part number written into a title ("the NP-570 battery"): letters and digits together, at least four characters. */
function numberInTitle(title: string): string | null {
  for (const t of title.split(/[\s,;:()]+/)) {
    const w = t.replace(/['’]s$/i, "");
    if (w.length >= 4 && /\d/.test(w) && /[A-Za-z]/.test(w) && !/^\d+(mm|mp|m|v|mah|ma)$/i.test(w)) return partKey(w);
  }
  return null;
}

/** What a request without a part number is about, as a set of words: "camera module rear", "battery pack". */
export function subjectWords(title: string): Set<string> {
  let t = title.toLowerCase();
  t = t.split(/\s(?:from|once|so|listing|which|because|when|until)\s|[,:;]|\(size/)[0]!;
  return new Set(t.replace(/['’]s\b/g, "").split(/[^a-z0-9-]+/).filter((w) => w && !FILE_WORDS.has(w)));
}

function subset(a: Set<string>, b: Set<string>): boolean {
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  if (s.size < 2) return false;
  for (const w of s) if (!l.has(w)) return false;
  return true;
}

export interface Groupable { id: string; mpn: string | null; title: string }

/** The key a request is grouped by: its part number, else a part number in its title, else its subject words. */
function identity(r: Groupable): { key: string | null; words: Set<string> } {
  const key = r.mpn ? partKey(r.mpn) : numberInTitle(r.title);
  return { key: key || null, words: key ? new Set() : subjectWords(r.title) };
}

/** The requests in groups, each group in the order the requests were given (oldest first, as the list is). */
export function groupRequests<T extends Groupable>(rows: T[]): T[][] {
  const ids = rows.map(identity);
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = ids[i]!, b = ids[j]!;
    const same = a.key && b.key ? samePart(a.key, b.key) : !a.key && !b.key ? subset(a.words, b.words) : false;
    if (same) parent[find(j)] = find(i);
  }
  const groups = new Map<number, T[]>();
  rows.forEach((r, i) => { const g = find(i); groups.set(g, [...(groups.get(g) ?? []), r]); });
  return [...groups.values()];
}

/** The reference kinds that answer a request of this kind. */
export function answers(kind: string, refKind: string): boolean {
  if (kind === "3d_model") return refKind === "model_3d";
  if (kind === "datasheet") return refKind === "datasheet";
  return true;
}
