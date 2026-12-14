#!/usr/bin/env node
/**
 * VX Design gateway: the only door a subscriber's computer (the VX Design desktop app) has into the service.
 *
 * It holds the database key and the AI key; the computers hold only their own device token. Each request names the
 * computer by its token; the gateway works out which account connected it, and lets it reach only that account's
 * projects: task work is claimed only from them, every id a call names must belong to one of them, files only under
 * their folders. AI calls are made here, with the service's key, and recorded against the task they were made for, so
 * what a subscriber sees on their usage page is exactly what was spent. Long calls (a circuit design can take 15
 * minutes) are streamed, so nothing in between cuts them off.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ANTHROPIC_API_KEY=... node services/orchestrator/src/gateway.ts
 *
 * Environment: PORT (default 8080); VX_LLM=offline for the offline stand-in (tests).
 *
 * Routes (JSON unless said):
 *   GET  /health
 *   POST /v1/connect/start   {device_name, os, app_version, capabilities}   -> {device_code, user_code, expires_at, interval}
 *   POST /v1/connect/poll    {device_code}                                  -> {status, device_token?}
 *   GET  /v1/me              (token)                                        -> {device_id, name, owner}
 *   POST /v1/call            (token) {method, args}                         -> {result} | {error}
 *   POST /v1/ai              (token) {execution_id, model?, effort?, max_tokens?, request}  -> NDJSON: {text}* then {result} | {error}
 *   PUT  /v1/files/<path>    (token) raw bytes; GET /v1/files/<path> (token) raw bytes
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ClaudeModel, DIGEST_MODEL, OfflineModel, usageCost, type LanguageModel } from "@vx/planning";
import { WorkerDb } from "./db.ts";
import { decode, encode, REMOTE_MODELS } from "./wire.ts";

type Device = { id: string; owner_id: string; name: string };
type Kind = "project" | "execution" | "task" | "tasks" | "run" | "freeze" | "versions" | "path" | "bucketPath" | "paths";
/** A call a computer may make: which arguments name something that must belong to its account, and where the worker id goes. */
interface Rule { args?: (Kind | null)[]; obj?: Partial<Record<string, Kind>>; worker?: number; check?: (args: unknown[]) => string | null }

const EXEC_FIELDS = new Set(["compute_seconds", "tool_versions"]);
const RULES: Record<string, Rule> = {
  // the lease cycle (worker id is always the computer's own)
  heartbeat: { args: ["execution"], worker: 1 },
  yieldExecution: { args: ["execution"], worker: 1 },
  acquireLock: { args: ["execution"], worker: 1 },
  addScratchVersion: { obj: { executionId: "execution", storagePath: "path" } },
  beginValidation: { args: ["execution"], worker: 1 },
  complete: { args: ["execution"], worker: 1 },
  fail: { args: ["execution"], worker: 1 },
  recordCost: { args: ["execution"], check: (a) => (a[1] === "ai_tokens" ? "AI costs are recorded by the gateway" : null) },
  log: { args: ["project", "execution"] },
  updateExecution: { args: ["execution"], check: (a) => Object.keys((a[1] ?? {}) as object).every((k) => EXEC_FIELDS.has(k)) ? null : "only compute_seconds and tool_versions" },
  markOnHold: { args: ["task"] },
  // reads and writes for the task's context
  task: { args: ["task"] }, run: { args: ["run"] }, progress: { args: ["run"] }, project: { args: ["project"] },
  inputsContext: { args: ["project"] }, currentFreeze: { args: ["project"] }, lookDescription: { args: ["freeze"] },
  saveLook: { args: ["freeze", "project"] }, lookContext: { args: ["project"] }, answeredQuestions: { args: ["project"] },
  saveDigest: { args: ["execution", "project", "task"] }, taskRequirements: { args: ["task"] }, usableOutputs: { args: ["tasks"] },
  upstreamOutputs: { args: ["task"] }, partRouteLines: { args: ["project"] }, enclosureDraft: { args: ["project"] },
  reviewNotes: { args: ["task"] }, upstreamVersions: { args: ["task"] }, upstreamVersion: { args: ["task"] },
  upstreamBoards: { args: ["task"] }, allUpstream: { args: ["task"] }, committedOutputs: { args: ["tasks"] },
  draftRelease: { args: ["project", null, null, "versions"] }, latestValidations: { args: ["tasks"] },
  testProcedures: { args: ["project"] }, addTestProcedure: { args: ["project"] }, requirementVerification: { args: ["project"] },
  boardJson: { args: ["task"] }, upstreamJson: { args: ["task"] }, registerPartModel: { obj: { projectId: "project" } },
  verifiedModels: { args: ["project"] }, taskRunSpend: { args: ["task", "run"] }, aiSpendProblem: { args: ["project"] },
  priorWorkAudits: { args: ["project"] }, priorWorkReferences: { args: ["project"] }, projectParts: { args: ["project"] },
  latestCommitted: { args: ["project"] }, projectRequirements: { args: ["project"] },
  scanStatus: { args: ["paths"] }, scanStatusIn: { args: ["bucketPath"] }, downloadFrom: { args: ["bucketPath"] },
  // harmless shared reads
  catalogParts: {}, onlineDisciplines: {}, requireVirusScan: {},
};
/** Calls answered here without touching anything (the service's own workers do these for everyone). */
const NOOP: Record<string, unknown> = {
  reapStale: 0, unreportedRuns: [], checkin: null, recordAiCall: "ok",
  claimModelCheck: null, claimConceptRound: null, claimRfqPacket: null, claimPriorWorkRegister: null, claimPlanRequest: null,
  claimFluxAudit: null, claimOcrJob: null, claimOptimization: null, claimImportConversion: null,
  nextFilesToScan: [], staleStagedUploads: [],
};

export class Gateway {
  readonly sb: SupabaseClient;
  readonly db: WorkerDb;
  private readonly model: (name?: string, effort?: string, maxTokens?: number) => LanguageModel;
  /** The result of the last AI cost record per execution ("over_budget" makes the worker stop at its next step). */
  private readonly spend = new Map<string, "ok" | "over_budget">();

  constructor(url: string, key: string, model?: Gateway["model"]) {
    this.sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    this.db = new WorkerDb(url, key);
    this.model = model ?? ((name, effort, maxTokens) => new ClaudeModel({ model: name, effort: effort as never, maxTokens }));
  }

  async device(req: IncomingMessage): Promise<Device | null> {
    const m = /^Bearer (vxd_[0-9a-f]{64})$/.exec(req.headers.authorization ?? "");
    if (!m) return null;
    const { data } = await this.sb.rpc("worker_device_by_token", { p_token: m[1] });
    const d = data as Device | null;
    return d?.id ? d : null;
  }

  /** The project an id belongs to (null if none). */
  private async projectOf(kind: Kind, id: string): Promise<string | null> {
    const one = async (table: string, col: string, sel = "project_id") => {
      const { data } = await this.sb.from(table).select(sel).eq(col, id).maybeSingle();
      return ((data as Record<string, unknown> | null)?.project_id as string | undefined) ?? null;
    };
    switch (kind) {
      case "project": return id;
      case "execution": return one("executions", "id");
      case "run": return one("runs", "id");
      case "freeze": return one("design_freezes", "id");
      case "task": {
        const { data } = await this.sb.from("tasks").select("plans(project_id)").eq("id", id).maybeSingle();
        return (data?.plans as unknown as { project_id: string } | null)?.project_id ?? null;
      }
      default: return null;
    }
  }

  /** Throws unless every id named in the call belongs to the device's account. */
  async authorize(dev: Device, rule: Rule, args: unknown[]): Promise<void> {
    const projects = new Set<string>();
    const paths: string[] = [];
    const add = async (kind: Kind, v: unknown) => {
      if (v == null) return;
      if (kind === "tasks") { for (const t of v as string[]) await add("task", t); return; }
      if (kind === "versions") {
        const ids = v as string[];
        const { data } = await this.sb.from("artifact_versions").select("project_id").in("id", ids);
        if ((data ?? []).length !== new Set(ids).size) throw new Forbidden("unknown version");
        for (const r of data ?? []) projects.add(r.project_id as string);
        return;
      }
      if (kind === "path") { paths.push(String(v)); return; }
      if (kind === "paths") { for (const p of v as string[]) paths.push(p); return; }
      if (kind === "bucketPath") return;
      if (typeof v !== "string") throw new Forbidden(`bad ${kind} id`);
      const p = await this.projectOf(kind, v);
      if (!p) throw new Forbidden(`unknown ${kind}`);
      projects.add(p);
    };
    for (const [i, kind] of (rule.args ?? []).entries()) {
      if (kind === "bucketPath") { paths.push(String(args[i + 1])); continue; }
      if (kind) await add(kind, args[i]);
    }
    for (const [k, kind] of Object.entries(rule.obj ?? {})) await add(kind!, (args[0] as Record<string, unknown> | undefined)?.[k]);
    for (const p of paths) {
      const first = p.split("/")[0] ?? "";
      if (p.includes("..") || !/^[0-9a-f-]{36}$/.test(first)) throw new Forbidden("files are reached only under a project folder");
      projects.add(first);
    }
    if (!projects.size) return;
    const { data } = await this.sb.from("projects").select("id").in("id", [...projects]).eq("created_by", dev.owner_id);
    if ((data ?? []).length !== projects.size) throw new Forbidden("that belongs to another account");
    const why = rule.check?.(args);
    if (why) throw new Forbidden(why);
  }

  async call(dev: Device, method: string, args: unknown[]): Promise<unknown> {
    const workerId = `device:${dev.id}`;
    if (method in NOOP) return NOOP[method];
    if (method === "claimFair") {
      const { data, error } = await this.sb.rpc("claim_next_for_account", { p_worker_id: workerId, p_account: dev.owner_id,
        p_lease_seconds: Math.min(Math.max(Number(args[1]) || 60, 15), 600), p_disciplines: args[2] ?? null });
      if (error) throw new Error(error.message);
      return (data as { id: string | null } | null)?.id ? data : null;
    }
    if (method === "finishRun") throw new Forbidden("run reports are written by the service");
    const rule = RULES[method];
    if (!rule || typeof (this.db as unknown as Record<string, unknown>)[method] !== "function") throw new Forbidden(`not allowed: ${method}`);
    const a = [...args];
    if (rule.worker != null) a[rule.worker] = workerId;
    if (rule.obj && a[0] && typeof a[0] === "object" && "workerId" in (a[0] as object)) a[0] = { ...(a[0] as object), workerId };
    await this.authorize(dev, rule, a);
    return (this.db as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[method]!(...a);
  }

  /** One AI call for a task the computer holds: made here, recorded here. */
  /** Everything an AI call must pass before it starts: refused here, before any reply is streamed. */
  async aiAllowed(dev: Device, body: { execution_id?: unknown; model?: string }): Promise<{ id: string; project_id: string }> {
    if (typeof body.execution_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.execution_id)) throw new Forbidden("that task is not held by this computer");
    const { data: exec } = await this.sb.from("executions").select("id, project_id, status, worker_id").eq("id", body.execution_id).maybeSingle();
    if (!exec || exec.worker_id !== `device:${dev.id}` || exec.status !== "running") throw new Forbidden("that task is not held by this computer");
    await this.authorize(dev, { args: ["project"] }, [exec.project_id]);
    if (body.model && ![...REMOTE_MODELS, DIGEST_MODEL].includes(body.model)) throw new Forbidden("model not offered");
    if (this.spend.get(exec.id) === "over_budget") throw new Forbidden("AI work is paused: this run's AI budget is used up");
    const stop = await this.db.aiSpendProblem(exec.project_id);
    if (stop) throw new Forbidden(`AI work is paused: ${stop}`);
    return exec;
  }

  async ai(dev: Device, body: { execution_id: string; model?: string; effort?: string; max_tokens?: number;
    request: { purpose: string; system: string; messages: unknown[]; schema: unknown; maxTokens?: number; effort?: string; cache?: "follow-up" } },
    onText: (t: string) => void, checked?: { id: string; project_id: string }): Promise<unknown> {
    const exec = checked ?? await this.aiAllowed(dev, body);
    const schema = z.fromJSONSchema(body.request.schema as never) as z.ZodType<unknown>;
    const req = { ...body.request, schema, messages: body.request.messages as never, effort: body.request.effort as never, onText };
    const t0 = Date.now();
    const model = this.model(body.model, body.effort, body.max_tokens);
    const record = async (usage: Parameters<typeof usageCost>[0], failed: boolean) => {
      try {
        const s = await this.db.recordAiCall(null, exec.id, { purpose: req.purpose, usage, costUsd: usageCost(usage), durationMs: Date.now() - t0, failed });
        this.spend.set(exec.id, s);
      } catch (e) { console.error(`AI cost record failed (${exec.id}): ${(e as Error).message}`); }
    };
    try {
      const r = await model.generate(req);
      await record(r.usage, false);
      return { ...r, recorded: true };
    } catch (e) {
      const u = (e as { usage?: Parameters<typeof usageCost>[0] }).usage;
      if (u) await record(u, true);
      throw e;
    }
  }

  spendStatus(executionId: string): "ok" | "over_budget" { return this.spend.get(executionId) ?? "ok"; }
}

export class Forbidden extends Error {}

async function body(req: IncomingMessage, limit = 50 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new Forbidden("too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
function send(res: ServerResponse, status: number, v: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(encode(v));
}

export function handler(g: Gateway) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
      if (req.method === "POST" && url.pathname === "/v1/connect/start") {
        const b = JSON.parse((await body(req, 64 * 1024)).toString() || "{}");
        const { data, error } = await g.sb.rpc("worker_connect_start", { p_device_name: String(b.device_name ?? ""), p_os: b.os ?? null,
          p_app_version: b.app_version ?? null, p_capabilities: b.capabilities ?? {} });
        if (error) return send(res, 429, { error: error.message });
        return send(res, 201, data);
      }
      if (req.method === "POST" && url.pathname === "/v1/connect/poll") {
        const b = JSON.parse((await body(req, 64 * 1024)).toString() || "{}");
        const { data, error } = await g.sb.rpc("worker_connect_poll", { p_device_code: String(b.device_code ?? "") });
        if (error) return send(res, 404, { error: error.message });
        return send(res, 200, data);
      }
      const dev = await g.device(req);
      if (!dev) return send(res, 401, { error: "this computer is not connected (or was disconnected): connect it again from the app" });
      if (req.method === "GET" && url.pathname === "/v1/me") return send(res, 200, { device_id: dev.id, name: dev.name });
      if (req.method === "POST" && url.pathname === "/v1/call") {
        const b = decode<{ method: string; args: unknown[] }>((await body(req)).toString());
        if (b.method === "recordAiCall") return send(res, 200, { result: g.spendStatus(String((b.args ?? [])[1] ?? "")) });
        return send(res, 200, { result: await g.call(dev, String(b.method), Array.isArray(b.args) ? b.args : []) });
      }
      if (req.method === "POST" && url.pathname === "/v1/ai") {
        const b = JSON.parse((await body(req)).toString());
        const exec = await g.aiAllowed(dev, b);
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
        // A line at least every 20 s, so proxies in between never see an idle connection.
        let pending = "";
        const flush = () => { if (pending) { res.write(JSON.stringify({ text: pending }) + "\n"); pending = ""; } };
        const tick = setInterval(() => { flush(); res.write("{}\n"); }, 20_000);
        try {
          const r = await g.ai(dev, b, (t) => { pending += t; if (pending.length > 2000) flush(); }, exec);
          flush();
          res.end(encode({ result: r }) + "\n");
        } catch (e) {
          flush();
          res.end(JSON.stringify({ error: (e as Error).message, usage: (e as { usage?: unknown }).usage ?? null }) + "\n");
        } finally { clearInterval(tick); }
        return;
      }
      if (url.pathname.startsWith("/v1/files/")) {
        const path = decodeURIComponent(url.pathname.slice("/v1/files/".length));
        await g.authorize(dev, { args: ["path"] }, [path]);
        if (req.method === "PUT") {
          await g.db.upload(path, new Uint8Array(await body(req, 500 * 1024 * 1024)), req.headers["content-type"] ?? "application/octet-stream");
          return send(res, 200, { ok: true });
        }
        if (req.method === "GET") {
          const bytes = await g.db.downloadBytes(path);
          res.writeHead(200, { "content-type": "application/octet-stream", "content-length": bytes.length });
          return res.end(Buffer.from(bytes));
        }
      }
      return send(res, 404, { error: "not found" });
    } catch (e) {
      const forbidden = e instanceof Forbidden;
      if (!res.headersSent) return send(res, forbidden ? 403 : 500, { error: (e as Error).message });
      res.end();
    }
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2); }
  if (process.env.VX_LLM !== "offline" && !process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY is required (or VX_LLM=offline)"); process.exit(2); }
  const g = new Gateway(url, key, process.env.VX_LLM === "offline" ? () => new OfflineModel() : undefined);
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer(handler(g));
  server.requestTimeout = 0;      // AI calls stream for up to ~20 minutes
  server.headersTimeout = 60_000;
  server.listen(port, () => console.log(`VX Design gateway listening on :${port}`));
}
