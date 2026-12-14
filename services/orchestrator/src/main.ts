#!/usr/bin/env node
/**
 * VX Design worker. Long-running; not for Vercel.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ANTHROPIC_API_KEY=... node services/orchestrator/src/main.ts
 *
 * Environment:
 *   WORKER_ID                 unique name (default: hostname-pid)
 *   WORKER_CONCURRENCY        executions at once (default 2)
 *   WORKER_LEASE_SECONDS      lease length; heartbeats every third of it (default 60)
 *   WORKER_POLL_MS            idle poll interval (default 3000)
 *   VX_LLM=offline            use the offline stand-in instead of Claude (labelled as such)
 *   VX_PLANNING_MODEL         Claude model id (default claude-opus-5-5)
 *   VX_COMPUTE_USD_PER_HOUR   charge for worker time against compute budgets (default 0.10)
 *   VX_STEP_DELAY_MS          pause after each step (tests use it to interrupt work mid-task)
 *   NEXAR_CLIENT_ID / NEXAR_CLIENT_SECRET      sourcing primary (Octopart data via Nexar)
 *   DIGIKEY_CLIENT_ID / DIGIKEY_CLIENT_SECRET  sourcing fallback A
 *   MOUSER_API_KEY                             sourcing fallback B
 *   VX_SOURCING=fixture       offline stand-in for the distributors (invented data, labelled); =off to disable
 *   GEMINI_API_KEY / OPENAI_API_KEY            concept images (Gemini "Nano Banana" preferred when both are set)
 *   VX_IMAGE_PROVIDER         gemini | openai;  VX_IMAGE_MODEL  override the provider's default model
 *   VX_IMAGES=fixture         offline placeholder images (labelled on the image); =off to disable
 *   CLAMD_HOST / CLAMD_PORT   ClamAV daemon for virus-scanning uploaded files (G6)
 */
import { hostname } from "node:os";
import { ClaudeModel, OfflineModel } from "@vx/planning";
import { imageProviderFromEnv, sourcingProvidersFromEnv } from "@vx/integrations";
import { WorkerDb } from "./db.ts";
import { detectEngineering } from "./engineering.ts";
import { executorsFor } from "./executors/index.ts";
import { Worker } from "./worker.ts";
import { processModelCheck } from "./models.ts";
import { processConceptRound } from "./concepts.ts";
import { processRfqPacket } from "./rfq.ts";
import { processFluxAudit } from "./flux.ts";
import { processImportConversion } from "./import-convert.ts";
import { processPlanRequest } from "./plans.ts";
import { processPriorWorkRegister } from "./prior-work.ts";
import { processOcrJob } from "./ocr.ts";
import { execFileSync } from "node:child_process";
import { processVirusScans, sweepStagedUploads } from "./scan.ts";
import { processOptimization } from "./optimize.ts";
import { scannerFromEnv } from "@vx/security";
import { GatewayClient, RemoteModel, remoteDb } from "./remote.ts";

/** A subscriber's computer: takes only its account's task steps, through the gateway. No background jobs (the service runs those). */
async function runOnDevice(base: string, token: string): Promise<void> {
  const g = new GatewayClient(base, token);
  // Disconnected on the website while running: say so and stop with exit code 3, which the app reads as "connect
  // again". A step in hand is not lost: its lease runs out and it resumes on another computer.
  g.onRevoked = () => { console.error("not connected: this computer was disconnected from its VX Design account"); process.exit(3); };
  const me = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
  if (!me.ok) { console.error(`not connected: ${(await me.json().catch(() => ({}))).error ?? me.status}`); process.exit(3); }
  const { device_id, name } = await me.json() as { device_id: string; name: string };
  const engineering = await detectEngineering();
  console.log(`connected as "${name}"; ${engineering ? `KiCad ${engineering.versions.kicad}` : "KiCad not found: circuit and board steps are left for other computers"}`);
  const remote = new RemoteModel(g, "");
  const worker = new Worker(remoteDb(g), {
    workerId: `device:${device_id}`,
    concurrency: Number(env("WORKER_CONCURRENCY", "1")),
    leaseSeconds: Number(env("WORKER_LEASE_SECONDS", "60")),
    pollMs: Number(env("WORKER_POLL_MS", "5000")),
    stepDelayMs: Number(env("VX_STEP_DELAY_MS", "0")),
    computeUsdPerHour: 0,          // the subscriber's own computer: no compute charge
    uncoveredGraceMs: 30_000,
    tools: { ...(engineering ? { kicad: engineering.versions.kicad, vx_eng: engineering.versions.vx_eng } : {}),
             ...(process.env.VX_APP_VERSION ? { app: process.env.VX_APP_VERSION } : {}),
             // KiCad installed on this computer (found by the app), whether or not this worker runs board steps yet.
             ...(process.env.VX_KICAD_FOUND ? { kicad_found: process.env.VX_KICAD_FOUND } : {}) },
  }, executorsFor(engineering, []), {
    model: remote, label: "Claude (through VX Design)", offline: false,
    modelFor: (executionId, opts) => remote.with(executionId, opts ?? {}),
  });
  let stops = 0;
  const stop = (why: string) => { if (++stops > 1) process.exit(1); worker.shutdown(why); };
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => stop("the app is closing"));
  // The Windows app has no gentle signal to send: it writes "stop" (pause, quit, update) on standard input, and a closed
  // input (the app went away) counts as stop too. The step in hand goes back to the queue and resumes elsewhere.
  if (process.env.VX_STDIN_CONTROL === "1") {
    let buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d: string) => { buf += d; if (/(^|\n)stop\s*$/m.test(buf)) stop("paused or closed in the app"); });
    process.stdin.on("end", () => stop("the app went away"));
  }
  await worker.run();
}

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is required`);
  return v;
}

// The desktop app: no keys on this computer; everything goes through the gateway with this computer's device token.
const gatewayUrl = process.env.VX_GATEWAY_URL, deviceToken = process.env.VX_DEVICE_TOKEN;
if (gatewayUrl && deviceToken) {
  await runOnDevice(gatewayUrl.replace(/\/+$/, ""), deviceToken);
  process.exit(0);
}

const url = env("SUPABASE_URL");
const key = env("SUPABASE_SERVICE_ROLE_KEY");

let model;
if (process.env.VX_LLM === "offline") {
  model = { model: new OfflineModel(), label: "Offline heuristic (not AI)", offline: true };
} else if (process.env.ANTHROPIC_API_KEY) {
  model = { model: new ClaudeModel(), label: process.env.VX_PLANNING_MODEL ?? "claude-opus-5-5", offline: false };
} else {
  console.error("No model configured: set ANTHROPIC_API_KEY, or VX_LLM=offline for the offline stand-in.");
  process.exit(2);
}

const engineering = await detectEngineering();
console.log(engineering
  ? `engineering tools: vx_eng ${engineering.versions.vx_eng}, KiCad ${engineering.versions.kicad}`
  : "engineering tools not found: this worker will not take schematic tasks");

const sourcing = sourcingProvidersFromEnv();
const sourcingOn = sourcing.filter((p) => p.configured());
console.log(sourcingOn.length ? `sourcing providers: ${sourcingOn.map((p) => `${p.label} (${p.role})`).join(", ")}`
                              : "no sourcing provider configured: this worker will not take sourcing tasks");

const worker = new Worker(new WorkerDb(url, key), {
  workerId: env("WORKER_ID", `${hostname()}-${process.pid}`),
  concurrency: Number(env("WORKER_CONCURRENCY", "2")),
  leaseSeconds: Number(env("WORKER_LEASE_SECONDS", "60")),
  pollMs: Number(env("WORKER_POLL_MS", "3000")),
  stepDelayMs: Number(env("VX_STEP_DELAY_MS", "0")),
  computeUsdPerHour: Number(env("VX_COMPUTE_USD_PER_HOUR", "0.10")),
  uncoveredGraceMs: Number(env("VX_UNCOVERED_GRACE_MS", "30000")),
  tools: engineering ? { kicad: engineering.versions.kicad, vx_eng: engineering.versions.vx_eng } : {},
}, executorsFor(engineering, sourcing), model);
if (engineering) {
  const db3d = new WorkerDb(url, key);
  const id = env("WORKER_ID", `${hostname()}-${process.pid}`);
  worker.addJob("3D model check", () => processModelCheck(db3d, engineering, id));
  const dbi = new WorkerDb(url, key);
  worker.addJob("design import conversions", () => processImportConversion(dbi, engineering, id));
}

// Concept images (M-CON): any worker with an image provider key (worker secret) takes concept rounds.
const images = imageProviderFromEnv();
if (images?.configured()) {
  const dbc = new WorkerDb(url, key);
  const id = env("WORKER_ID", `${hostname()}-${process.pid}`);
  console.log(`concept images: ${images.label} (${images.model})`);
  worker.addJob("concepts", () => processConceptRound(dbc, model, images, id));
} else {
  console.log("no image provider configured: this worker will not take concept rounds");
}

// RFQ packets (M-RFQ): no external service needed, so every worker takes them.
{
  const dbr = new WorkerDb(url, key);
  const id = env("WORKER_ID", `${hostname()}-${process.pid}`);
  worker.addJob("rfq packets", () => processRfqPacket(dbr, id));
  // Flux import audits (G5): deterministic checks plus the model for the design history.
  const dbf = new WorkerDb(url, key);
  worker.addJob("flux audits", () => processFluxAudit(dbf, model, id));
  // Plans too large for the web server's request limit.
  const dbp = new WorkerDb(url, key);
  worker.addJob("plans", () => processPlanRequest(dbp, model, id));
  // The prior-work register: earlier work read from every prior-work document.
  const dbw = new WorkerDb(url, key);
  worker.addJob("prior-work register", () => processPriorWorkRegister(dbw, model, id));
  // Optimization proposals (§14): deterministic; alternates are looked up with the configured sourcing providers.
  const dbo = new WorkerDb(url, key);
  worker.addJob("optimization", () => processOptimization(dbo, sourcing, id));
}

// OCR of scanned knowledge-base PDFs: any worker with Tesseract and pdftoppm installed (the worker image has both).
{
  const has = (cmd: string, flag: string) => { try { execFileSync(cmd, [flag], { stdio: "ignore" }); return true; } catch { return false; } };
  if (has("tesseract", "--version") && has("pdftoppm", "-v")) {
    const dbocr = new WorkerDb(url, key);
    worker.addJob("ocr", () => processOcrJob(dbocr, env("WORKER_ID", `${hostname()}-${process.pid}`)));
  } else {
    console.log("tesseract or pdftoppm not installed: this worker will not take OCR jobs");
  }
}

// Virus scanning (G6): any worker that can reach a ClamAV daemon (CLAMD_HOST, CLAMD_PORT) scans uploaded files.
const scanner = scannerFromEnv();
if (scanner) {
  const dbs = new WorkerDb(url, key);
  const id = env("WORKER_ID", `${hostname()}-${process.pid}`);
  try { console.log(`virus scanning: ${await scanner.version()}`); } catch (e) { console.error(`virus scanner not reachable yet: ${(e as Error).message}`); }
  worker.addJob("virus scans", () => processVirusScans(dbs, scanner, id));
} else {
  console.log("no virus scanner configured (CLAMD_HOST): uploaded files are not scanned");
}

// Staged uploads (deployment): sweep browser-staged copies that were never collected.
{
  const dbu = new WorkerDb(url, key);
  const id = env("WORKER_ID", `${hostname()}-${process.pid}`);
  worker.addJob("staged upload sweep", () => sweepStagedUploads(dbu, id));
}

let signals = 0;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (++signals > 1) process.exit(1);
    console.log(`${sig}: finishing current steps, then yielding work back to the queue`);
    worker.shutdown();
  });
}

await worker.run();
