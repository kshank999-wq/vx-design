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
 * It is written against the web's Request/Response, so the same code runs as the website's /api/gateway routes on
 * Vercel and as a plain Node server (gateway-server.ts: local tests). Files never pass through it: it checks the path
 * and hands back a short-lived signed link for the storage bucket (Vercel caps request bodies at 4.5 MB).
 *
 * Routes (JSON unless said):
 *   GET  /health
 *   POST /v1/connect/start   {device_name, os, app_version, capabilities}   -> {device_code, user_code, expires_at, interval}
 *   POST /v1/connect/poll    {device_code}                                  -> {status, device_token?}
 *   GET  /v1/me              (token)                                        -> {device_id, name, owner}
 *   POST /v1/call            (token) {method, args}                         -> {result} | {error}
 *   POST /v1/ai              (token) {execution_id, model?, effort?, max_tokens?, request, batch?}
 *                            -> NDJSON: {text}* then {result} | {error} | {pending}: a call still going near the host's time
 *                               limit (or asked with batch: true) is sent on as a batch, and {pending} says which
 *   POST /v1/ai/poll         (token) {execution_id, model?, request, pending}  -> {result} | {pending} | {error}
 *   POST /v1/files/link      (token) {path, mode: "upload"|"download"}    -> {url} (PUT the bytes to it, or GET them)
 *   GET  /v1/releases/latest; POST /v1/releases, /v1/releases/publish (the signed build's GitHub identity)
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ClaudeModel, DeadlineError, DIGEST_MODEL, usageCost, type BatchAttempt, type LanguageModel } from "@vx/planning";
import { BUCKET, WorkerDb } from "./db.ts";
import { OidcError, verifyGithubOidc } from "./github-oidc.ts";
import { createHash } from "node:crypto";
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
  priorWorkAudits: { args: ["project"] }, priorWorkReferences: { args: ["project"] }, projectParts: { args: ["project"] }, partLibraryFiles: { args: ["project"] },
  latestCommitted: { args: ["project"] }, projectRequirements: { args: ["project"] },
  scanStatus: { args: ["paths"] }, scanStatusIn: { args: ["bucketPath"] }, downloadFrom: { args: ["bucketPath"] },
  // harmless shared reads
  catalogParts: {}, onlineDisciplines: {}, requireVirusScan: {},
};
/** Calls answered here without touching anything (the service's own workers do these for everyone). */
const NOOP: Record<string, unknown> = {
  reapStale: 0, unreportedRuns: [], recordAiCall: "ok",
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

  /** How long a streamed AI call may run here before it is sent on as a batch (the host stops requests after 800 s). */
  private readonly aiDeadlineMs = Number(process.env.VX_GATEWAY_AI_DEADLINE_MS ?? 700_000);

  constructor(url: string, key: string, model?: Gateway["model"]) {
    this.sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    this.db = new WorkerDb(url, key);
    this.model = model ?? ((name, effort, maxTokens) => new ClaudeModel({ model: name, effort: effort as never, maxTokens }));
  }

  async device(req: Request): Promise<Device | null> {
    const m = /^Bearer (vxd_[0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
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
    if (method === "checkin") {
      // The computer's own entry in the worker list: what it can do (counted only for its owner's runs) and its tools.
      const disciplines = (Array.isArray(args[1]) ? args[1] : []).filter((d): d is string => typeof d === "string" && /^[a-z_]{1,32}$/.test(d)).slice(0, 32);
      const tools = Object.fromEntries(Object.entries((args[2] && typeof args[2] === "object" ? args[2] : {}) as Record<string, unknown>)
        .filter(([k, v]) => /^[\w.-]{1,32}$/.test(k) && typeof v === "string").slice(0, 20).map(([k, v]) => [k, (v as string).slice(0, 80)]));
      await this.db.checkin(workerId, disciplines, tools);
      // Shown on the subscriber's "Your computers" page.
      await this.sb.from("worker_devices").update({ app_version: tools.app ?? null, capabilities: { kicad: tools.kicad ?? null, kicad_found: tools.kicad_found ?? null, disciplines } }).eq("id", dev.id);
      return null;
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
    request: { purpose: string; system: string; messages: unknown[]; schema: unknown; maxTokens?: number; effort?: string; cache?: "follow-up" };
    batch?: boolean },
    onText: (t: string) => void, checked?: { id: string; project_id: string }): Promise<unknown> {
    const exec = checked ?? await this.aiAllowed(dev, body);
    const schema = z.fromJSONSchema(body.request.schema as never) as z.ZodType<unknown>;
    const stop = new AbortController();
    const req = { ...body.request, schema, messages: body.request.messages as never, effort: body.request.effort as never, onText, signal: stop.signal };
    const t0 = Date.now();
    const model = this.model(body.model, body.effort, body.max_tokens);
    // A batch has no time limit: used when a call would outlast this host (asked so by the computer, or on the deadline).
    const toBatch = async (attempt?: BatchAttempt) => {
      if (!(model instanceof ClaudeModel)) throw new Error("this call is too long for the website's gateway");
      const id = await model.submitBatch(req, exec.id, attempt);
      return { pending: { batch: id, constrained: attempt?.constrained ?? true, since: new Date().toISOString() } };
    };
    if (body.batch) return toBatch();
    const timer = setTimeout(() => stop.abort(), this.aiDeadlineMs);
    const record = async (usage: Parameters<typeof usageCost>[0], failed: boolean) => {
      try {
        const s = await this.db.recordAiCall(null, exec.id, { purpose: req.purpose, usage, costUsd: usageCost(usage), durationMs: Date.now() - t0, failed });
        this.spend.set(exec.id, s);
      } catch (e) { console.error(`AI cost record failed (${exec.id}): ${(e as Error).message}`); }
    };
    try {
      const r = await model.generate(req);
      await record(r.usage, false);
      // The budget state travels with the reply: on Vercel the next call may reach another copy of the gateway.
      return { ...r, recorded: true, spend: this.spendStatus(exec.id) };
    } catch (e) {
      const u = (e as { usage?: Parameters<typeof usageCost>[0] }).usage;
      if (u) await record(u, true);
      if (e instanceof DeadlineError) return toBatch(e.attempt);
      throw e;
    } finally { clearTimeout(timer); }
  }

  /** A batch sent on by ai(): its reply once done (recorded like any call), or {pending} while it is still worked on. */
  async aiPoll(dev: Device, body: { execution_id: string; model?: string; request: { purpose: string; schema: unknown };
    pending: { batch?: unknown; constrained?: unknown; since?: unknown } }): Promise<unknown> {
    const exec = await this.aiAllowed(dev, body);
    const id = String(body.pending?.batch ?? "");
    if (!/^msgbatch_[A-Za-z0-9]+$/.test(id)) throw new Forbidden("not a batch");
    const model = this.model(body.model);
    if (!(model instanceof ClaudeModel)) throw new Error("batches need Claude");
    const schema = z.fromJSONSchema(body.request.schema as never) as z.ZodType<unknown>;
    const req = { purpose: String(body.request?.purpose ?? "ai"), system: "", messages: [], schema };
    // The batch's only request is named after the task, so another computer's batch gives nothing here.
    const r = await model.batchResult(req, id, exec.id, body.pending.constrained !== false);
    if (!r) return { pending: body.pending };
    const since = Date.parse(String(body.pending.since ?? "")) || Date.now();
    try {
      const s = await this.db.recordAiCall(null, exec.id, { purpose: req.purpose, usage: r.usage, costUsd: usageCost(r.usage), durationMs: Date.now() - since, failed: false });
      this.spend.set(exec.id, s);
    } catch (e) { console.error(`AI cost record failed (${exec.id}): ${(e as Error).message}`); }
    return { ...r, recorded: true, spend: this.spendStatus(exec.id) };
  }

  spendStatus(executionId: string): "ok" | "over_budget" { return this.spend.get(executionId) ?? "ok"; }
}

export class Forbidden extends Error {}

class TooLarge extends Error {}

async function bodyBytes(req: Request, limit: number): Promise<Uint8Array> {
  if (Number(req.headers.get("content-length") ?? 0) > limit) throw new TooLarge("too large");
  const b = new Uint8Array(await req.arrayBuffer());
  if (b.length > limit) throw new TooLarge("too large");
  return b;
}
const text = async (req: Request, limit = 64 * 1024) => new TextDecoder().decode(await bodyBytes(req, limit));
const json = async (req: Request, limit = 64 * 1024) => JSON.parse((await text(req, limit)) || "{}");
function send(status: number, v: unknown): Response {
  return new Response(encode(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
interface Release { id: string; platform: string; version: string; file_name: string; file_path: string; sha256: string; size_bytes: number;
  signed: boolean; notes: string | null; published_at: string | null }

/** The newest published release for a platform, as the website and the app show it (null if none). */
export async function latestRelease(g: Gateway, platform = "windows") {
  const { data } = await g.sb.from("app_releases").select("*").eq("platform", platform).not("published_at", "is", null)
    .order("published_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const r = data as Release;
  return { version: r.version, file_name: r.file_name, sha256: r.sha256, size_bytes: r.size_bytes, signed: r.signed,
    notes: r.notes, published_at: r.published_at as string, url: g.sb.storage.from("downloads").getPublicUrl(r.file_path).data.publicUrl };
}

/** Releases of the desktop app: registered, uploaded and published by the signed build; read by anyone. */
async function releases(g: Gateway, req: Request, path: string, url: URL): Promise<Response> {
  const rel = g.sb.from("app_releases");
  if (req.method === "GET" && path === "/v1/releases/latest") {
    const r = await latestRelease(g, url.searchParams.get("platform") ?? "windows");
    return r ? send(200, r) : send(404, { error: "no release published yet" });
  }
  if (req.method !== "POST") return send(404, { error: "not found" });
  const claims = await verifyGithubOidc(req.headers.get("authorization") ?? undefined);
  const b = await json(req);
  if (path === "/v1/releases") {
    // Register (or re-register an unpublished) version, and hand back a one-time upload link for its file.
    if (!VERSION_RE.test(String(b.version)) || !/^[A-Za-z0-9._-]{1,120}$/.test(String(b.file_name)) || !/^[0-9a-f]{64}$/.test(String(b.sha256))
        || !(Number(b.size_bytes) > 0)) return send(400, { error: "version, file_name, sha256 and size_bytes are required" });
    const { data: old } = await rel.select("*").eq("platform", "windows").eq("version", b.version).maybeSingle();
    if ((old as Release | null)?.published_at) return send(409, { error: `version ${b.version} is already published` });
    const file_path = `windows/${b.version}/${b.file_name}`;
    const row = { platform: "windows", version: b.version, file_name: b.file_name, file_path, sha256: b.sha256, size_bytes: Number(b.size_bytes),
      signed: !!b.signed, notes: typeof b.notes === "string" ? b.notes.slice(0, 4000) : null, commit_sha: claims.sha };
    const { data, error } = old ? await rel.update(row).eq("id", (old as Release).id).select("id").single() : await rel.insert(row).select("id").single();
    if (error) throw new Error(error.message);
    const up = await g.sb.storage.from("downloads").createSignedUploadUrl(file_path, { upsert: true });
    if (up.error) throw new Error(up.error.message);
    return send(201, { release_id: (data as { id: string }).id, upload_url: up.data.signedUrl });
  }
  if (path === "/v1/releases/publish") {
    const { data } = await rel.select("*").eq("id", String(b.release_id ?? "")).maybeSingle();
    const r = data as Release | null;
    if (!r) return send(404, { error: "release not found" });
    if (r.published_at) return send(200, { version: r.version, published_at: r.published_at });
    // The file must be in place, byte for byte what the build declared.
    const dl = await g.sb.storage.from("downloads").download(r.file_path);
    if (dl.error) return send(409, { error: "the file has not been uploaded" });
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== Number(r.size_bytes) || sha !== r.sha256) return send(409, { error: `uploaded file is ${bytes.length} bytes (sha256 ${sha}); expected ${r.size_bytes} (${r.sha256})` });
    const { data: done, error } = await rel.update({ published_at: new Date().toISOString() }).eq("id", r.id).select("version, published_at").single();
    if (error) throw new Error(error.message);
    return send(200, done);
  }
  return send(404, { error: "not found" });
}

/** The gateway as a web handler. `prefix` is where it is mounted ("/api/gateway" on the website, "" standalone). */
export function gatewayHandler(g: Gateway, prefix = "") {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || "/" : url.pathname;
    try {
      if (req.method === "GET" && path === "/health") return send(200, { ok: true });
      if (req.method === "POST" && path === "/v1/connect/start") {
        const b = await json(req);
        const { data, error } = await g.sb.rpc("worker_connect_start", { p_device_name: String(b.device_name ?? ""), p_os: b.os ?? null,
          p_app_version: b.app_version ?? null, p_capabilities: b.capabilities ?? {} });
        if (error) return send(429, { error: error.message });
        return send(201, data);
      }
      if (req.method === "POST" && path === "/v1/connect/poll") {
        const b = await json(req);
        const { data, error } = await g.sb.rpc("worker_connect_poll", { p_device_code: String(b.device_code ?? "") });
        if (error) return send(404, { error: error.message });
        return send(200, data);
      }
      if (path.startsWith("/v1/releases")) return await releases(g, req, path, url);
      const dev = await g.device(req);
      if (!dev) return send(401, { error: "this computer is not connected (or was disconnected): connect it again from the app" });
      if (req.method === "GET" && path === "/v1/me") return send(200, { device_id: dev.id, name: dev.name });
      if (req.method === "POST" && path === "/v1/call") {
        const b = decode<{ method: string; args: unknown[] }>(await text(req, 4 * 1024 * 1024));
        if (b.method === "recordAiCall") return send(200, { result: g.spendStatus(String((b.args ?? [])[1] ?? "")) });
        return send(200, { result: await g.call(dev, String(b.method), Array.isArray(b.args) ? b.args : []) });
      }
      if (req.method === "POST" && path === "/v1/files/link") {
        const b = await json(req);
        const p = String(b.path ?? "");
        await g.authorize(dev, { args: ["path"] }, [p]);
        const store = g.sb.storage.from(BUCKET);
        if (b.mode === "upload") {
          const { data, error } = await store.createSignedUploadUrl(p, { upsert: true });
          if (error) throw new Error(error.message);
          return send(200, { url: data.signedUrl });
        }
        const { data, error } = await store.createSignedUrl(p, 600);
        if (error) return send(404, { error: `download ${p}: ${error.message}` });
        return send(200, { url: data.signedUrl });
      }
      if (req.method === "POST" && path === "/v1/ai/poll") {
        const b = await json(req, 4 * 1024 * 1024);
        try { return send(200, { result: await g.aiPoll(dev, b) }); } catch (e) {
          if (e instanceof Forbidden) throw e;
          return send(200, { error: (e as Error).message, usage: (e as { usage?: unknown }).usage ?? null });
        }
      }
      if (req.method === "POST" && path === "/v1/ai") {
        const b = await json(req, 4 * 1024 * 1024);
        const exec = await g.aiAllowed(dev, b);
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(ctl) {
            // A line at least every 20 s, so proxies in between never see an idle connection.
            let pending = "";
            const write = (s: string) => ctl.enqueue(enc.encode(s));
            const flush = () => { if (pending) { write(JSON.stringify({ text: pending }) + "\n"); pending = ""; } };
            const tick = setInterval(() => { flush(); write("{}\n"); }, 20_000);
            try {
              const r = await g.ai(dev, b, (t) => { pending += t; if (pending.length > 2000) flush(); }, exec);
              flush();
              write(encode({ result: r }) + "\n");
            } catch (e) {
              flush();
              write(JSON.stringify({ error: (e as Error).message, usage: (e as { usage?: unknown }).usage ?? null }) + "\n");
            } finally { clearInterval(tick); ctl.close(); }
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
      }
      return send(404, { error: "not found" });
    } catch (e) {
      const status = e instanceof Forbidden ? 403 : e instanceof TooLarge ? 413 : e instanceof OidcError ? e.status : 500;
      return send(status, { error: (e as Error).message });
    }
  };
}
