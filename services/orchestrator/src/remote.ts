/**
 * The desktop worker's side of the gateway: the same WorkerDb and LanguageModel the worker uses everywhere, but every
 * call goes to the gateway with this computer's device token. The computer holds no database key and no AI key.
 */
import { toJSONSchema } from "zod";
import { ModelOutputError, type GenerateRequest, type GenerateResult, type LanguageModel, type Usage } from "@vx/planning";
import type { WorkerDb } from "./db.ts";
import { decode, encode } from "./wire.ts";

export class GatewayError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export class GatewayClient {
  readonly base: string;
  private readonly token: string;
  /** Called when the gateway no longer accepts this computer's token (it was disconnected on the website). */
  onRevoked?: () => void;
  constructor(base: string, token: string) { this.base = base; this.token = token; }

  private headers(extra: Record<string, string> = {}) { return { authorization: `Bearer ${this.token}`, ...extra }; }

  /** Retries network failures and server errors (not refusals), so a dropped connection does not fail a task. */
  private async fetch(path: string, init: RequestInit, tries = 5): Promise<Response> {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`${this.base}${path}`, init);
        if (r.status === 401) this.onRevoked?.();
        if (r.status >= 500 && r.status !== 501 && i < tries - 1) throw new Error(`gateway ${r.status}`);
        return r;
      } catch (e) {
        if (i >= tries - 1) throw e;
        await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
      }
    }
  }

  async call(method: string, args: unknown[]): Promise<unknown> {
    const r = await this.fetch("/v1/call", { method: "POST", headers: this.headers({ "content-type": "application/json" }), body: encode({ method, args }) });
    const j = decode<{ result?: unknown; error?: string }>(await r.text());
    if (!r.ok) throw new GatewayError(`${method}: ${j.error ?? r.status}`, r.status);
    return j.result;
  }

  /** Files go straight to and from storage: the gateway checks the path and hands back a short-lived signed link. */
  private async link(path: string, mode: "upload" | "download"): Promise<string> {
    const r = await this.fetch("/v1/files/link", { method: "POST", headers: this.headers({ "content-type": "application/json" }), body: JSON.stringify({ path, mode }) });
    const j = await r.json().catch(() => ({})) as { url?: string; error?: string };
    if (!r.ok || !j.url) throw new GatewayError(`${mode} ${path}: ${j.error ?? r.status}`, r.status);
    return j.url;
  }

  async upload(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const url = await this.link(path, "upload");
    const r = await fetch(url, { method: "PUT", headers: { "content-type": contentType, "x-upsert": "true" }, body: bytes as BodyInit });
    if (!r.ok) throw new GatewayError(`upload ${path}: ${(await r.text().catch(() => "")).slice(0, 300) || r.status}`, r.status);
  }

  async download(path: string): Promise<Uint8Array> {
    const url = await this.link(path, "download");
    const r = await fetch(url);
    if (!r.ok) throw new GatewayError(`download ${path}: ${r.status}`, r.status);
    return new Uint8Array(await r.arrayBuffer());
  }

  /** The AI budget state the gateway returned with the last reply for each task ("over_budget" stops the task). */
  readonly spend = new Map<string, "ok" | "over_budget">();
  /** Purposes whose calls outlasted the website's time limit: sent straight to a batch. */
  readonly longPurposes = new Set<string>();
  pollMs = 30_000;

  /** One AI call, streamed: text arrives as it is written; the last line carries the result or the error. */
  async ai(body: Record<string, unknown>, onText?: (t: string) => void): Promise<{ output: unknown; assistantMessage: unknown; usage: Usage }> {
    const r = await fetch(`${this.base}/v1/ai`, { method: "POST", headers: this.headers({ "content-type": "application/json" }), body: JSON.stringify(body) });
    if (r.status === 401) this.onRevoked?.();
    if (!r.ok || !r.body) throw new GatewayError(`AI call: ${(await r.json().catch(() => ({}))).error ?? r.status}`, r.status);
    type Last = { result?: { output: unknown; assistantMessage: unknown; usage: Usage }; error?: string; usage?: Usage | null };
    let buf = "";
    const got: { last: Last | null } = { last: null };
    const dec = new TextDecoder();
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = decode<{ text?: string; result?: never; error?: string }>(line);
        if (m.text) onText?.(m.text);
        if ("result" in m || "error" in m) got.last = m as Last;
      }
    }
    let last = got.last;
    if (!last) throw new GatewayError("AI call: the connection ended before the reply", 502);
    // Too long for the website's time limit: sent on as a batch. Asked again every 30 s until it is done; calls
    // for the same purpose go straight to a batch from now on.
    const purpose = String((body.request as { purpose?: string } | undefined)?.purpose ?? "");
    let pending = (last.result as { pending?: unknown } | undefined)?.pending;
    if (pending) {
      this.longPurposes.add(purpose);
      onText?.("\n[this answer is long: it is being finished as a batch, which can take several minutes]\n");
    }
    while (pending) {
      await new Promise((r) => setTimeout(r, this.pollMs));
      const p = await fetch(`${this.base}/v1/ai/poll`, { method: "POST", headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify({ execution_id: body.execution_id, model: body.model, pending,
          // Reading the reply needs only what it is for and its shape, not the prompt again.
          request: { purpose, schema: (body.request as { schema?: unknown } | undefined)?.schema } }) }).catch(() => null);
      if (!p) continue; // no connection right now: ask again
      if (p.status === 401) this.onRevoked?.();
      if (p.status >= 500 || p.status === 429) continue; // the website is busy: ask again
      const j = decode<Last>(await p.text());
      if (!p.ok) throw new GatewayError(`AI call: ${(j as { error?: string }).error ?? p.status}`, p.status);
      last = j;
      pending = j.error ? undefined : (j.result as { pending?: unknown } | undefined)?.pending;
    }
    if (last.error) throw new ModelOutputError(last.error, last.usage ?? undefined);
    const spend = (last.result as { spend?: string } | undefined)?.spend;
    if ((spend === "ok" || spend === "over_budget") && typeof body.execution_id === "string") this.spend.set(body.execution_id, spend);
    return last.result!;
  }
}

/** A WorkerDb whose every method is answered by the gateway. */
export function remoteDb(g: GatewayClient): WorkerDb {
  const special: Record<string, (...a: unknown[]) => Promise<unknown>> = {
    upload: (path, body, type) => g.upload(path as string, body as Uint8Array, type as string),
    downloadBytes: (path) => g.download(path as string),
    downloadText: async (path) => new TextDecoder().decode(await g.download(path as string)),
    // The gateway already recorded the call; its budget answer came back with the reply.
    recordAiCall: async (_project, executionId) => g.spend.get(executionId as string) ?? "ok",
  };
  return new Proxy({} as WorkerDb, {
    get(_t, name) {
      if (typeof name !== "string" || name === "then") return undefined;
      return special[name] ?? ((...args: unknown[]) => g.call(name, args));
    },
  });
}

/** The AI, through the gateway: made there with the service's key, and recorded there against this task. */
export class RemoteModel implements LanguageModel {
  private readonly g: GatewayClient;
  private readonly executionId: string;
  private readonly opts: { model?: string; effort?: string; maxTokens?: number };
  constructor(g: GatewayClient, executionId: string, opts: { model?: string; effort?: string; maxTokens?: number } = {}) {
    this.g = g; this.executionId = executionId; this.opts = opts;
  }

  /** The same model for another task, or with other settings (the short digest calls use a smaller model). */
  with(executionId: string, opts: RemoteModel["opts"] = this.opts): RemoteModel { return new RemoteModel(this.g, executionId, opts); }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    const r = await this.g.ai({
      execution_id: this.executionId, model: this.opts.model, effort: this.opts.effort, max_tokens: this.opts.maxTokens,
      ...(this.g.longPurposes.has(req.purpose) ? { batch: true } : {}),
      request: { purpose: req.purpose, system: req.system, messages: req.messages, schema: toJSONSchema(req.schema),
                 maxTokens: req.maxTokens, effort: req.effort, cache: req.cache },
    }, req.onText);
    // The gateway checked the reply against a copy of the schema; check it against the real one (refinements, defaults).
    const parsed = req.schema.safeParse(r.output);
    if (!parsed.success) {
      throw new ModelOutputError(`${req.purpose}: the reply did not match the expected format (${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}).`, r.usage);
    }
    return { output: parsed.data, assistantMessage: r.assistantMessage as never, usage: r.usage };
  }
}
