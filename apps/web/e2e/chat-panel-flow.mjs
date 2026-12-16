// End-to-end test of the chat on the left of every screen: it is on project pages and on pages outside a project (showing
// the last project opened), the menu has Download, and the chat can act on the workflow ("stop everything").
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
const owner = { email: `chatpanel-${Date.now()}@example.test`, password: "correct-horse-battery" };
const { data: u, error: ue } = await admin.auth.admin.createUser({ ...owner, email_confirm: true });
assert.ifError(ue);
const { data: project, error: pe } = await admin.from("projects").insert({ name: "Chat panel test", created_by: u.user.id }).select("id").single();
assert.ifError(pe);

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/projects/);
  await page.getByRole("link", { name: "Download" }).first().waitFor();

  // A project page: the chat is on the left.
  await page.goto(`${BASE}/projects/${project.id}/plan`);
  const side = page.getByTestId("chat-dock");
  await side.waitFor();
  assert.ok(await side.getByText("Chat panel test").isVisible(), "the chat names the project");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/plan.png` });

  // Outside a project: the same chat, for the last project opened.
  await page.goto(`${BASE}/knowledge`);
  await side.waitFor();
  assert.ok(await side.getByRole("link", { name: "Chat panel test" }).isVisible(), "the last project's chat is on other pages");

  // The chat acts on the workflow.
  await side.getByRole("textbox").fill("stop everything");
  await side.getByRole("button", { name: /send/i }).click();
  await side.getByText(/Nothing was running|Stopped everything/).waitFor({ timeout: 60_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/knowledge.png` });

  // Folding it leaves a narrow strip; it stays folded on the next page.
  await side.getByRole("button", { name: /close/i }).click();
  await page.getByTestId("chat-dock-open").waitFor();
  await page.goto(`${BASE}/projects`);
  await page.getByTestId("chat-dock-open").waitFor();
  await page.getByRole("link", { name: "Download" }).first().click();
  await page.waitForURL(/\/download/);
  console.log("chat panel flow: ok");
} finally {
  await browser.close();
}
