/**
 * The desktop app's path, end to end against a real Supabase stack: a computer connects (device flow), its worker runs
 * with only the device token and the gateway's address, does its owner's task steps through the gateway (AI made and
 * recorded there), and cannot reach another account's project, files or work.
 *
 *   ./scripts/test-gateway.sh
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { OfflineModel } from "@vx/planning";
import { Gateway, handler } from "../src/gateway.ts";
import { GatewayClient } from "../src/remote.ts";

const URL = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
const skip = !URL || !SERVICE || !ANON ? "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY are required" : false;
const MAIN = join(import.meta.dirname, "../src/main.ts");
const admin = () => createClient(URL!, SERVICE!, { auth: { persistSession: false } });

async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 90_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function owner(label: string): Promise<{ user: SupabaseClient; id: string }> {
  const email = `gw-${label}-${Date.now()}@example.test`, password = "correct-horse-battery";
  const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  const user = createClient(URL!, ANON!, { auth: { persistSession: false } });
  assert.ifError((await user.auth.signInWithPassword({ email, password })).error);
  return { user, id: data.user!.id };
}

async function runFor(user: SupabaseClient, label: string): Promise<{ projectId: string; planId: string; runId: string }> {
  const { data: project, error: pe } = await user.from("projects").insert({ name: `Gateway ${label}` }).select("id").single();
  assert.ifError(pe);
  assert.ifError((await user.from("requirements").insert([
    { project_id: project!.id, ref_code: "REQ-FUN-001", kind: "functional", text: "Output SMPTE LTC", priority: "must" },
    { project_id: project!.id, ref_code: "REQ-PWR-001", kind: "power", text: "Run from 5 V USB", priority: "must" },
  ])).error);
  const tests = [{ id: "AT1", description: "Reviewed", method: "human_review" }];
  const { data: planId, error } = await user.rpc("create_plan_version", { p_project_id: project!.id, p_payload: {
    summary: "Gateway test plan",
    tasks: [
      { key: "architecture", title: "Architecture", discipline: "architecture", requirement_refs: ["REQ-FUN-001"], acceptance_tests: tests },
      { key: "power-budget", title: "Power budget", discipline: "power", upstream_keys: ["architecture"], requirement_refs: ["REQ-PWR-001"], acceptance_tests: tests },
    ],
  } });
  assert.ifError(error);
  assert.ifError((await user.rpc("submit_plan", { p_plan_id: planId })).error);
  assert.ifError((await user.rpc("decide_plan", { p_plan_id: planId, p_approve: true, p_note: null })).error);
  const { data: runId, error: ae } = await user.rpc("authorize_run", {
    p_plan_id: planId, p_mode: "autonomous", p_max_ai_spend_usd: 5, p_max_compute_spend_usd: 5,
    p_allowed_risk_levels: ["low", "medium"], p_max_retries_per_task: 1, p_name: `gateway ${label}`,
  });
  assert.ifError(ae);
  return { projectId: project!.id, planId: planId as string, runId: runId as string };
}

test("a connected computer works on its own account's steps through the gateway, and nothing else", { skip, timeout: 240_000 }, async () => {
  const gw = new Gateway(URL!, SERVICE!, () => new OfflineModel());
  const server: Server = createServer(handler(gw));
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let worker: ChildProcess | null = null;
  try {
    const a = await owner("a"), b = await owner("b");
    const runA = await runFor(a.user, "A");
    const runB = await runFor(b.user, "B");

    // Connect: the app asks, the subscriber allows it in the browser, the app's poll gets its token once.
    const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const start = await post("/v1/connect/start", { device_name: "Test bench", os: "Windows 11", app_version: "0.1.0", capabilities: {} }) as { device_code: string; user_code: string };
    assert.match(start.user_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal((await post("/v1/connect/poll", { device_code: start.device_code }) as { status: string }).status, "pending");
    assert.ifError((await a.user.rpc("computer_connect_decide", { p_user_code: start.user_code, p_approve: true, p_device_name: null })).error);
    const got = await post("/v1/connect/poll", { device_code: start.device_code }) as { status: string; device_token: string; device_id: string };
    assert.equal(got.status, "approved");
    assert.match(got.device_token, /^vxd_[0-9a-f]{64}$/);
    assert.equal((await post("/v1/connect/poll", { device_code: start.device_code }) as { status: string }).status, "expired", "the token is handed out once");

    // Without a token, or with a wrong one: nothing.
    assert.equal((await fetch(`${base}/v1/me`)).status, 401);
    assert.equal((await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer vxd_${"0".repeat(64)}` } })).status, 401);

    // The computer's own view: B's project, tasks and files are out of reach; dangerous calls are refused.
    const g = new GatewayClient(base, got.device_token);
    const { data: bTask } = await admin().from("tasks").select("id").eq("plan_id", runB.planId).limit(1).single();
    const refused = async (what: string, p: Promise<unknown>) => {
      await assert.rejects(p, (e: Error & { status?: number }) => e.status === 403 || /403|another account|not allowed|unknown|project folder/.test(e.message), what);
    };
    await refused("another account's task", g.call("task", [bTask!.id]));
    await refused("another account's project", g.call("project", [runB.projectId]));
    await refused("another account's run", g.call("progress", [runB.runId]));
    await refused("another account's files", g.upload(`${runB.projectId}/artifacts/x.txt`, new TextEncoder().encode("x"), "text/plain"));
    await refused("another account's files", g.download(`${runB.projectId}/artifacts/x.txt`));
    await refused("a path outside any project", g.upload(`../etc/x`, new TextEncoder().encode("x"), "text/plain"));
    await refused("raw execution updates", g.call("updateExecution", ["00000000-0000-0000-0000-000000000000", { status: "complete" }]));
    await refused("writing run reports", g.call("finishRun", [runA.runId, "completed", {}, null]));
    await refused("the parts catalog", g.call("recordPart", [{}, []]));
    await refused("unknown methods", g.call("client", []));
    assert.equal(await g.call("project", [runA.projectId]).then((p) => (p as { name: string }).name), "Gateway A", "its own project is readable");
    await refused("an AI call for a task it does not hold", g.ai({ execution_id: "00000000-0000-0000-0000-000000000000", request: {} }));

    // The worker runs with only the gateway address and the device token: no database key, no AI key.
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v != null && !/SUPABASE|ANTHROPIC|VX_LLM/.test(k)) env[k] = v;
    worker = spawn(process.execPath, [MAIN], {
      env: { ...env, VX_GATEWAY_URL: base, VX_DEVICE_TOKEN: got.device_token, WORKER_POLL_MS: "300", WORKER_LEASE_SECONDS: "10", VX_ENGINEERING: "off" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: string[] = [];
    worker.stdout!.on("data", (d) => { out.push(String(d)); if (process.env.WORKER_VERBOSE) process.stdout.write(d); });
    worker.stderr!.on("data", (d) => { out.push(String(d)); process.stderr.write(d); });

    // Architecture is done (it waits for the owner's OK), on this computer.
    const exec = await waitFor("the computer to finish the first step", async () => {
      const { data } = await admin().from("executions").select("id, worker_id, status, task_id, tasks(key)").eq("run_id", runA.runId).eq("status", "succeeded");
      return (data ?? []).find((e) => (e.tasks as unknown as { key: string }).key === "architecture");
    });
    assert.equal(exec.worker_id, `device:${got.device_id}`, "done by the connected computer");
    // Its AI calls were made by the gateway and recorded against the task.
    const { data: costs } = await admin().from("cost_events").select("kind, purpose, execution_id, duration_ms").eq("execution_id", exec.id).eq("kind", "ai_tokens");
    assert.ok((costs ?? []).length >= 1, "AI calls recorded against the step");
    assert.ok((costs ?? []).every((c) => c.duration_ms != null), "recorded by the gateway (with their duration), once each");
    // Its output is stored under the project's folder.
    const { data: versions } = await admin().from("artifact_versions").select("storage_path").eq("produced_by_task_id", exec.task_id);
    assert.ok((versions ?? []).length && versions!.every((v) => v.storage_path.startsWith(`${runA.projectId}/`)));

    // Account B's run was never touched by this computer.
    const { data: bExecs } = await admin().from("executions").select("worker_id").eq("run_id", runB.runId);
    assert.ok((bExecs ?? []).every((e) => !String(e.worker_id).startsWith("device:")), "never another account's work");

    // Disconnecting it in the browser: the token stops at once.
    assert.ifError((await a.user.rpc("computer_disconnect", { p_device_id: got.device_id })).error);
    assert.equal((await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${got.device_token}` } })).status, 401);
  } finally {
    if (worker && worker.exitCode === null) { const ex = new Promise((r) => worker!.once("exit", r)); worker.kill("SIGKILL"); await ex; }
    server.close();
  }
});
