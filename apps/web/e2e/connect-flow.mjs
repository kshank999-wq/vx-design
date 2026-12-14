// End-to-end test of connecting a computer (the VX Design desktop app) from the browser: the app's Connect link sends a
// signed-out subscriber to sign in and back, the page shows the app's code, Connect hands the app its token (once), the
// computer is listed under Your computers, and Disconnect stops it. The download page and the app's update check are
// public.
//
// Needs the app running (VX_LLM=offline) and the local Supabase stack.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createClient } = createRequire(join(here, "../../../services/orchestrator/package.json"))("@supabase/supabase-js");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const { SUPABASE_URL: URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE } = process.env;
if (!URL || !SERVICE) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const owner = { email: `connect-${Date.now()}@example.test`, password: "correct-horse-battery" };
const { error: ue } = await admin.auth.admin.createUser({ ...owner, email_confirm: true });
assert.ifError(ue);

// What the app does when Connect is clicked (through the gateway, which calls this with the service key).
const { data: start, error: se } = await admin.rpc("worker_connect_start",
  { p_device_name: "Bench PC", p_os: "Windows 11", p_app_version: "0.1.0", p_capabilities: { kicad: "9.0.4" } });
assert.ifError(se);
const poll = async () => (await admin.rpc("worker_connect_poll", { p_device_code: start.device_code })).data;
assert.equal((await poll()).status, "pending");

const browser = await chromium.launch();
try {
  // Public pages, signed out.
  const anon = await (await browser.newContext()).newPage();
  await anon.goto(`${BASE}/download`);
  await anon.getByRole("heading", { name: "The VX Design app" }).waitFor();
  assert.ok(await anon.getByTestId("download").or(anon.getByTestId("download-none")).isVisible());
  const latest = await anon.request.get(`${BASE}/api/app/latest`);
  assert.ok([200, 404].includes(latest.status()), "the update check answers, signed out");
  assert.match(latest.headers()["content-type"] ?? "", /json/);

  // The app opens the browser at /connect?code=…; a signed-out subscriber signs in and comes back.
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`${BASE}/connect?code=${start.user_code}`);
  await page.waitForURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/connect\?code=/);
  assert.equal(await page.getByTestId("connect-code").innerText(), start.user_code);
  await page.getByText("Bench PC").first().waitFor();
  await page.getByLabel("Name for this computer").fill("Workshop PC");
  await page.getByTestId("connect-approve").click();
  await page.waitForURL(/\/account\/computers/);
  await page.getByText("Workshop PC is connected").waitFor();
  // The app's poll now gets its token, once; the computer then appears in the list.
  const got = await poll();
  assert.equal(got.status, "approved");
  assert.match(got.device_token, /^vxd_/);
  assert.notEqual((await poll()).status, "approved", "the token is handed out once");
  assert.ok((await admin.rpc("worker_device_by_token", { p_token: got.device_token })).data?.id, "the token works");
  await page.reload();
  const row = page.getByTestId("computer-row");
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /Workshop PC[\s\S]*Windows 11[\s\S]*Online[\s\S]*0\.1\.0[\s\S]*KiCad 9\.0\.4/);

  // The same code again: already used.
  await page.goto(`${BASE}/connect?code=${start.user_code}`);
  await page.getByTestId("connect-done").or(page.getByTestId("connect-expired")).waitFor();

  // Disconnect: the token stops at once.
  await page.goto(`${BASE}/account/computers`);
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByText("Disconnected. Any step").waitFor();
  assert.equal(await page.getByTestId("computer-row").count(), 0);
  const { data: after } = await admin.rpc("worker_device_by_token", { p_token: got.device_token });
  assert.ok(!after || !after.id, "the token no longer works");

  // From the account page.
  await page.goto(`${BASE}/account`);
  await page.getByTestId("computers-link").getByRole("link", { name: "Your computers" }).waitFor();
  console.log("connect flow: ok");
} finally {
  await browser.close();
}
