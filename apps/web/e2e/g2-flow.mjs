// End-to-end test of G2: authorize a run in the browser, close the browser, kill the worker
// mid-task, let another worker resume it, then come back to approve, continue and read the
// completion report. Checks the database for duplicate committed work.
//
// Needs: the app running (BASE_URL, default http://localhost:3000) with VX_LLM=offline, the
// local Supabase stack, and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for the workers and the
// database checks. ./scripts/test-e2e-g2.sh sets these up.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB_URL || !SB_KEY) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const SHOTS = process.env.SCREENSHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const SPEC = join(here, "../../../tests/fixtures/specs/sample-timecode-board.md");
const WORKER = join(here, "../../../services/orchestrator/src/main.ts");
const owner = { email: `g2-owner-${Date.now()}@example.test`, password: "correct-horse-battery" };
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let step = 0;
const workers = new Set();

/** Service-role read through PostgREST (the test's view of the truth). */
async function db(path) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function waitFor(what, fn, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
function startWorker(id, env = {}) {
  const child = spawn(process.execPath, [WORKER], {
    env: { ...process.env, WORKER_ID: id, VX_LLM: "offline", WORKER_CONCURRENCY: "1", WORKER_POLL_MS: "300",
           WORKER_LEASE_SECONDS: "5", VX_UNCOVERED_GRACE_MS: "3000", VX_ENGINEERING: "off", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.stdout.on("data", (d) => process.env.WORKER_VERBOSE && process.stdout.write(d));
  workers.add(child);
  child.once("exit", () => workers.delete(child));
  return child;
}
async function kill(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const exited = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await exited;
}
async function newPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  return context.newPage();
}
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${String(++step).padStart(2, "0")}-${name}.png`), fullPage: true });
}
async function expectNoError(page) {
  const alert = page.locator(".banner-error");
  if (await alert.count()) throw new Error(`Unexpected error banner: ${await alert.first().innerText()}`);
}
async function signIn(page, user, create = false) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: create ? "Create account" : "Sign in" }).click();
  await page.waitForURL(/\/projects$/);
}
const runStatus = async (runId) => (await db(`runs?id=eq.${runId}&select=status,report,stop_reason`))[0];
const taskStatus = async (planId) => Object.fromEntries((await db(`tasks?plan_id=eq.${planId}&select=key,status`)).map((t) => [t.key, t.status]));

let browser = await chromium.launch();
try {
  // --- Setup through the UI: project, spec, requirements, approved plan -------------------
  let page = await newPage(browser);
  await signIn(page, owner, true);
  await page.getByLabel("Name").fill("Timecode board (G2 e2e)");
  await page.getByLabel(/Stage gates/).uncheck();  // this flow tests runs without stage sign-offs
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  const projectUrl = page.url();
  const projectId = projectUrl.split("/").pop();
  await page.goto(`${projectUrl}?tab=documents`);
  await page.getByLabel("Specification file").setInputFiles(SPEC);
  await page.getByRole("button", { name: "Upload" }).click();
  await page.getByText(/Uploaded sample-timecode-board\.md/).waitFor();
  await page.getByRole("button", { name: "Extract requirements" }).click();
  await page.getByText(/\d+ requirements · /).first().waitFor();
  await page.goto(`${projectUrl}?tab=plans`);
  await page.getByRole("button", { name: "Generate plan from requirements" }).click();
  await page.waitForURL(/\/plans\/[0-9a-f-]{36}/);
  const planUrl = page.url().split("?")[0];
  const planId = planUrl.split("/").pop();
  await page.getByTestId("approve-now").getByRole("button", { name: "Approve only" }).click();
  await page.getByText(/Plan v1 approved: it is the plan in use now/).waitFor();
  console.log("✓ plan approved (offline stand-in)");

  // --- Authorize an unattended run, then close the browser --------------------------------
  await page.getByLabel("Name", { exact: true }).fill("Overnight 1");
  await page.getByLabel("How often to ask you").selectOption("professional");
  await page.getByLabel("AI limit ($)").fill("2");
  await page.getByRole("button", { name: "Start the work" }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}/);
  await expectNoError(page);
  const run1Url = page.url().split("?")[0];
  const run1 = run1Url.split("/").pop();
  await page.getByText("you can close this page").waitFor();
  // The live panel shows the run is going, with spend and a way to raise the budget.
  const livePanel = page.getByTestId("live-panel");
  await livePanel.waitFor();
  assert.match(await livePanel.innerText(), /(Starting|Between steps: starting the next one|Working on \d+ step)[\s\S]*AI used so far \$0\.00 of your \$/);
  await livePanel.getByLabel(/AI limit \$/).fill("200");
  await livePanel.getByRole("button", { name: "Raise the limits" }).click();
  await page.getByText(/Budget raised to \$200 AI/).waitFor();
  // Every project page shows the run under the project menu, with a way back to it.
  await page.goto(page.url().replace(/\/runs\/.*$/, "/workspace"));
  const strip = page.getByTestId("live-strip");
  await strip.waitFor();
  assert.match(await strip.innerText(), /Run \d+ (in progress|working)[\s\S]*AI \$\d+\.\d\d of \$200[\s\S]*Open the run/);
  await strip.getByRole("link", { name: "Open the run →" }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}/);
  await shot(page, "run-authorized");
  await browser.close();
  browser = null;
  console.log("✓ run authorized; browser closed");

  // --- Worker A starts, checkpoints, and is killed mid-task -------------------------------
  const a = startWorker("worker-A", { VX_STEP_DELAY_MS: "2000" });
  const victim = await waitFor("worker A to checkpoint the architecture draft", async () =>
    (await db(`executions?run_id=eq.${run1}&worker_id=eq.worker-A&status=eq.running&checkpoint_seq=gte.2&select=id,attempt,task_id`))[0]);
  await kill(a);
  console.log("✓ worker A killed after drafting (checkpoint 2)");

  const b = startWorker("worker-B");
  const r1 = await waitFor("run 1 report", async () => { const r = await runStatus(run1); return r?.report ? r : null; }, 90_000);
  const execs1 = await db(`executions?run_id=eq.${run1}&select=id,status,attempt,resumed_from_id,worker_id&order=created_at`);
  const resumed = execs1.find((e) => e.resumed_from_id === victim.id);
  assert.ok(resumed, "worker B resumed the killed execution");
  assert.equal(resumed.attempt, victim.attempt, "same attempt, no retry used");
  assert.equal(execs1.find((e) => e.id === victim.id).status, "interrupted");
  assert.equal(r1.status, "stopped");
  // Build ahead: the power budget and the envelope ran on the architecture's checked result while it waited for an OK.
  assert.match(r1.report.headline, /0 of 6 steps done; 3 waiting for your OK/);
  const envApproval = await db(`approvals?task_id=eq.${(await db(`tasks?plan_id=eq.${planId}&key=eq.enclosure-envelope&select=id`))[0].id}&status=eq.pending&select=reason,built_ahead`);
  assert.ok(/built ahead on "[^"]+", which still waits for your OK/.test(envApproval[0]?.reason ?? ""), JSON.stringify(envApproval));
  console.log("✓ worker B resumed from the checkpoint; later steps built ahead; run 1 stopped awaiting approval");

  // --- Come back: the report and the approval are waiting ---------------------------------
  browser = await chromium.launch();
  page = await newPage(browser);
  await signIn(page, owner);
  await page.goto(run1Url);
  await page.getByTestId("run-report").waitFor();
  assert.equal(await page.getByTestId("run-status").innerText(), "Stopped: needs you");
  await page.getByText(/^Look at "[^"]+" and give your OK \(then "[^"]+", "[^"]+" can go ahead\)\.$/).waitFor();
  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByText(/try 1 \(carried on where it left off\)/).waitFor();
  await page.getByRole("tab", { name: "Summary" }).click();
  await page.getByText("Interrupted, then carried on").waitFor();
  const approval = page.locator(".approval[data-task=architecture]");
  await approval.getByRole("link", { name: /architecture\/brief v1/ }).waitFor();
  await shot(page, "run1-report-awaiting-approval");

  // The brief is labelled as offline output, not engineering.
  await approval.getByRole("link", { name: /architecture\/brief v1/ }).click();
  await page.getByText("Offline stand-in.", { exact: false }).first().waitFor();
  await page.getByText("Checked, waiting for your OK").waitFor();
  await shot(page, "artifact-brief");
  await page.goto(run1Url);

  assert.match(await page.locator(".approval[data-task=architecture]").getByTestId("decide-effects").innerText(), /Approve: this result is kept as final[\s\S]*Send back:/);
  // Approval order: a result built ahead can't be approved before what it was built on.
  await page.locator(".approval[data-task=power-budget]").getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator("p.banner-error").getByText(/Give your OK to "[^"]+" first: this result was built on it\./).waitFor();
  await page.goto(run1Url);
  await page.locator(".approval[data-task=architecture]").getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText("Approved: outputs committed").waitFor();
  console.log("✓ architecture approved from the run page; approval order enforced");

  // --- What's holding up the design -------------------------------------------------------
  // Right after the approval a later step can show "can continue now" for a moment, until a worker picks it up.
  const want = /1 of 6 steps done · 2 waiting for your OK · 3 waiting on other parts/;
  await waitFor("the status summary to settle", async () => {
    await page.goto(`${projectUrl}/status`);
    return want.test(await page.getByTestId("status-summary").innerText());
  }, 30_000).catch(async () => assert.match(await page.getByTestId("status-summary").innerText(), want));
  const holds = page.getByTestId("holdups");
  await holds.waitFor();
  const holdText = await holds.innerText();
  assert.match(holdText, /Decisions to make[\s\S]*Your OK on “[^”]+”[\s\S]*To clear it: look at the result[\s\S]*Holds up \d+ steps?:/);
  assert.match(holdText, /Tools[\s\S]*No design computer can do “Circuit drawing” right now[\s\S]*To clear it: start the design computer/);
  const areas = await page.getByTestId("areas").innerText();
  assert.match(areas, /Overall design[\s\S]*Architecture/i);
  assert.match(areas, /waits for: /);
  assert.doesNotMatch(holdText + areas, /\$\d/, "no money on the report");
  await shot(page, "design-status");
  await page.context().addCookies([{ name: "vx-lang", value: "fr", url: BASE }]);
  await page.goto(`${projectUrl}/status`);
  await page.getByRole("heading", { name: "Ce qui retient la conception" }).waitFor();
  assert.match(await page.getByTestId("holdups").innerText(), /Décisions à prendre[\s\S]*Votre accord sur[\s\S]*Pour lever : /);
  await page.context().addCookies([{ name: "vx-lang", value: "en", url: BASE }]);
  console.log("✓ the design status report lists hold-ups, what they hold up and what clears them (English and French)");
  await page.goto(run1Url);

  // --- Continue the same run: power budget and envelope run; schematic has no executor yet --------
  const continueRun = async (auto) => {
    const cont = page.getByTestId("continue-run");
    if (!auto) { await cont.locator("summary", { hasText: "Options" }).click(); await cont.getByLabel("run straight through").uncheck(); }
    await cont.getByRole("button", { name: /continue/i }).click();
    await page.getByText(/^The run continues/).waitFor();
    assert.equal(page.url().split("?")[0], run1Url, "the same run continues; no new run");
    await waitFor("the run to stop again", async () => { const r = await runStatus(run1); return r?.status === "stopped" && r.report; }, 90_000);
    await page.goto(run1Url);
    await page.getByTestId("run-report").waitFor();
  };
  await continueRun(false);
  await page.locator(".approval[data-task=power-budget]").getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText("Approved: outputs committed").waitFor();
  // Overnight: the envelope still waiting is approved by continuing straight through, and nothing stops for approval after.
  await continueRun(true);
  const autoApproved = await db(`approvals?task_id=eq.${(await db(`tasks?plan_id=eq.${planId}&key=eq.enclosure-envelope&select=id`))[0].id}&select=status,response_note`);
  assert.ok(autoApproved.some((x) => x.status === "approved" && /every VX Design check passed/.test(x.response_note)), JSON.stringify(autoApproved));
  await page.getByText(/"Schematic capture" needs the circuit and board tools on the design computer/).waitFor();
  assert.match(await page.getByTestId("what-to-do").innerText(), /What you need to do/);
  // The chat beside it: a question to the design agent, answered on the run page.
  const chat = page.getByTestId("run-chat");
  await chat.getByLabel("Message to the design agent").fill("Why did the run stop?");
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Sent.").waitFor();
  await page.getByTestId("run-chat").locator(".msg-assistant").last().waitFor();
  assert.match(await page.getByTestId("run-chat").innerText(), /Why did the run stop\?/);
  await shot(page, "run-report-waiting-for-kicad");
  const tasks = await taskStatus(planId);
  assert.deepEqual(tasks, {
    architecture: "complete", "power-budget": "complete", "enclosure-envelope": "complete",
    schematic: "ready", "pcb-layout": "ready", verification: "ready",
  });
  console.log("✓ the same run continued twice (approval by hand, then straight through): briefs committed; schematic waits for a KiCad worker");

  // --- No duplicate committed work, no repeated model calls -------------------------------
  const versions = await db(`artifact_versions?project_id=eq.${projectId}&select=id,status,produced_by_task_id,artifact_id`);
  const committed = versions.filter((v) => v.status === "committed");
  assert.equal(committed.length, 3, "three committed briefs");
  assert.equal(new Set(committed.map((v) => v.produced_by_task_id)).size, 3, "one committed version per task");
  assert.equal(versions.length, 3, "no duplicate scratch versions");
  const allExecs = await db(`executions?project_id=eq.${projectId}&select=id,task_id,tasks(key)`);
  const calls = {};
  for (const e of allExecs) {
    const logs = await db(`execution_logs?execution_id=eq.${e.id}&message=like.model%20call*&select=message`);
    for (const l of logs) {
      const k = /\(task_digest\)/.test(l.message) ? `${e.tasks.key} summary` : e.tasks.key;
      calls[k] = (calls[k] ?? 0) + 1;
    }
  }
  // One design call and one plain-language summary per task: none repeated across the worker kill and resume.
  assert.deepEqual(calls, { architecture: 1, "power-budget": 1, "enclosure-envelope": 1,
    "architecture summary": 1, "power-budget summary": 1, "enclosure-envelope summary": 1 });
  console.log("✓ exactly one model call and one committed version per task");

  // The workspace activity feed: plain sentences with step names, never AI calls or costs.
  await page.goto(`${projectUrl}/workspace`);
  const feed = await page.getByTestId("ws-log").innerText();
  assert.match(feed, /What the design computer did lately/);
  assert.match(feed, /Finished/);
  assert.doesNotMatch(feed, /model call|\$\d|claude-|step \w+: (started|done)/, "no internal lines in the feed");
  await shot(page, "workspace-activity");
  console.log("✓ workspace activity in plain sentences, no AI calls or costs");

  // The same feed in French: the lines are said again from the stored events, not translated text.
  await page.context().addCookies([{ name: "vx-lang", value: "fr", url: BASE }]);
  await page.goto(`${projectUrl}/workspace`);
  const feedFr = await page.getByTestId("ws-log").innerText();
  assert.match(feedFr, /Ce que l'ordinateur de conception a fait récemment/);
  assert.match(feedFr, /Terminé|Commencé/);
  assert.doesNotMatch(feedFr, /\bFinished\b|\bStarted\b|model call|\$\d|claude-/, "no English event lines or internal lines");
  await page.context().addCookies([{ name: "vx-lang", value: "en", url: BASE }]);
  console.log("✓ the activity feed reads in French too");

  // --- Project overview lists the runs; outsiders see nothing -----------------------------
  await page.goto(`${projectUrl}?tab=plans`);
  await page.getByText(/Overnight 1/).first().waitFor();
  await shot(page, "project-runs");
  const other = await newPage(browser);
  await signIn(other, { email: `g2-outsider-${Date.now()}@example.test`, password: "correct-horse-battery" }, true);
  const resp = await other.goto(run1Url);
  assert.equal(resp.status(), 404, "outsider gets 404 for the run");
  console.log("✓ outsiders cannot open the run");

  // --- Plan the way forward: an addendum (v1B) that keeps finished steps and solves each hold-up ----------
  await page.goto(`${projectUrl}/plan`);
  const wf = page.getByTestId("way-forward");
  await wf.waitFor();
  assert.match(await wf.innerText(), /writes an addendum: plan v1B/);
  await wf.getByRole("button", { name: "Revise and Update Plan" }).click();
  await page.waitForURL(/\/plan\?/, { timeout: 120_000 });
  await expectNoError(page);
  await page.getByRole("heading", { name: /Plan v1B/ }).waitFor();
  const add = await page.getByTestId("plan-addendum").innerText();
  assert.match(add, /An addendum to plan v1/);
  assert.match(add, /What's left/);
  assert.match(add, /Problems and how to solve them/);
  await shot(page, "plan-addendum");
  const [addPlan] = await db(`plans?project_id=eq.${projectId}&label=eq.1B&select=id,version,status,generator`);
  assert.ok(addPlan, "the addendum is stored as plan 1B");
  assert.equal(addPlan.generator.addendum.of_version, 1);
  const addTasks = await db(`tasks?plan_id=eq.${addPlan.id}&select=key,title,description`);
  const oldTasks = await db(`tasks?plan_id=eq.${planId}&select=key,title,description,status`);
  for (const t of oldTasks.filter((x) => x.status === "complete")) {
    const n = addTasks.find((x) => x.key === t.key);
    assert.ok(n, `finished step ${t.key} kept`);
    assert.equal(n.description, t.description, `finished step ${t.key} unchanged`);
  }
  const doneBefore = oldTasks.filter((x) => x.status === "complete").length;
  assert.ok(doneBefore > 0, "some steps were finished before the addendum");
  assert.match(await page.locator("main").innerText(), new RegExp(`\\d+ steps · ${doneBefore} done`), "the draft shows the finished steps it keeps as done");
  assert.match(add, /needs a worker or tool set up/, "a missing design computer is a tools problem");
  console.log(`✓ "Revise and Update Plan" made plan v1B: what's left, ${addPlan.generator.addendum.problems.length} problem(s) with solutions, finished steps kept`);

  await kill(b);
  console.log("\nG2 end-to-end flow passed.");
} catch (e) {
  console.error("\n✗ G2 end-to-end flow failed:", e.message);
  process.exitCode = 1;
} finally {
  for (const w of workers) w.kill("SIGKILL");
  await browser?.close();
}
