// End-to-end test of the in-app help.
//  - Help is in the main menu; the index lists topics by group and has a search.
//  - A topic page opens with its one-sentence summary; button names are in bold.
//  - The "?" next to the walkthrough shows the summary on hover and opens the topic.
//
// Needs the app running and the local Supabase stack (./scripts/test-e2e-help.sh).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createClient } = createRequire(join(here, "../../../services/orchestrator/package.json"))("@supabase/supabase-js");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const { SUPABASE_URL: URL, SUPABASE_ANON_KEY: ANON } = process.env;
if (!URL || !ANON) throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required");
const SHOTS = process.env.SCREENSHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };
const stamp = Date.now();
const owner = { email: `help-${stamp}@example.test`, password: "correct-horse-battery" };

const browser = await chromium.launch();
let page;
try {
  page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })).newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/projects$/);
  const api = createClient(URL, ANON, { auth: { persistSession: false } });
  assert.ifError((await api.auth.signInWithPassword(owner)).error);
  const { data: project } = await api.from("projects").insert({ name: `Help ${stamp}` }).select("id").single();

  // Help is in the main menu; it opens with one sentence and lists every topic by group.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Help" }).click();
  await page.waitForURL(/\/help$/);
  assert.match(await page.getByTestId("page-intro").innerText(), /Plain answers about using VX Design/);
  const topics = await page.getByTestId("help-topics").innerText();
  for (const t of ["Your first project, step by step", "Tries at a step (attempts)", "Approving a plan", "Reading a report", "Listening instead of reading"]) assert.ok(topics.includes(t), t);
  console.log("✓ help index lists the topics by group");
  await shot(page, "01-help-index");

  // Searching narrows the list; a word that matches nothing says so in plain words.
  await page.getByLabel("Search help").fill("router copper");
  await page.getByRole("button", { name: "Search" }).click();
  await page.waitForURL(/q=router/);
  assert.deepEqual(await page.getByTestId("help-topics").locator("li strong").allInnerTexts(), ["Tries at a step (attempts)"]);
  await page.getByLabel("Search help").fill("xyzzy");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByTestId("help-none").waitFor();
  console.log("✓ search narrows the topics");

  // A topic page: the summary first, then the detail with the on-screen button names in bold, then related topics.
  await page.goto(`${BASE}/help/attempts`);
  assert.match(await page.getByTestId("page-intro").innerText(), /one complete try at a step/);
  assert.ok((await page.getByTestId("help-body").locator("strong").allInnerTexts()).includes("Try again"));
  assert.ok((await page.getByRole("heading", { name: "See also" }).count()) === 1);
  console.log("✓ a topic page opens with its one-sentence summary");
  await shot(page, "02-help-topic");

  // On a project, the walkthrough's "?" shows the summary on hover and opens the full topic.
  await page.goto(`${BASE}/projects/${project.id}`);
  const tip = page.getByTestId("help-tip-getting-started");
  await tip.hover();
  await tip.getByRole("tooltip").waitFor({ state: "visible" });
  assert.match(await tip.getByRole("tooltip").innerText(), /Five short steps/);
  await shot(page, "03-help-tooltip");
  await tip.getByRole("link").click();
  await page.waitForURL(/\/help\/getting-started$/);
  console.log("✓ the walkthrough's tooltip summarizes and links to its topic");

  // Every topic page renders (no broken links between topics).
  await page.goto(`${BASE}/help`);
  const hrefs = await page.getByTestId("help-topics").locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  for (const h of hrefs) assert.equal((await page.request.get(`${BASE}${h}`)).status(), 200, h);
  console.log(`✓ all ${hrefs.length} topic pages open`);
  console.log("Help flow passed.");
} catch (e) {
  if (page && process.env.FAIL_SHOT) await page.screenshot({ path: process.env.FAIL_SHOT, fullPage: true });
  throw e;
} finally {
  await browser.close();
}
