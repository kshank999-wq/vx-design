// End-to-end test of switching the language (translation, step 9 of the plain-language plan).
//  - The browser's language is used until a choice is made: a French browser gets French straight away.
//  - Choosing English in the top bar redraws the page in English and is remembered; choosing Français switches back.
//  - In French: the menu, the walkthrough, the guided set-up and the help (index, topics, tooltip) are French, the page
//    says lang="fr-CA" (so read-aloud uses a French voice), and every French help topic page opens.
//
// Needs the app running and the local Supabase stack (./scripts/test-e2e-language.sh).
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
const { SUPABASE_URL: URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE } = process.env;
if (!URL || !ANON || !SERVICE) throw new Error("SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are required");
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const SHOTS = process.env.SCREENSHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };
const stamp = Date.now();
const owner = { email: `lang-${stamp}@example.test`, password: "correct-horse-battery" };

const browser = await chromium.launch();
let page;
try {
  // A French-speaking browser.
  page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: "fr-CA" })).newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/projects$/);
  const api = createClient(URL, ANON, { auth: { persistSession: false } });
  assert.ifError((await api.auth.signInWithPassword(owner)).error);
  const { data: project } = await api.from("projects").insert({ name: `Langue ${stamp}` }).select("id").single();

  await page.goto(`${BASE}/projects/${project.id}`);
  assert.equal(await page.locator("html").getAttribute("lang"), "fr-CA");
  assert.equal(await page.getByTestId("language").inputValue(), "fr");
  const main = page.getByRole("navigation", { name: "Principal" });
  await main.getByRole("link", { name: "Projets" }).waitFor();
  const walk = page.getByTestId("walkthrough");
  assert.match(await walk.innerText(), /Étape 1 sur 5[\s\S]*Dites-nous ce que vous voulez fabriquer/i);
  const projectNav = page.getByRole("navigation", { name: "Projet", exact: true });
  for (const name of ["Vue d'ensemble", "Données", "À faire", "Exécutions", "Espace de travail"]) await projectNav.getByRole("link", { name, exact: true }).waitFor();
  await projectNav.locator("summary", { hasText: "Définir" }).click();
  await projectNav.getByRole("link", { name: "Configuration guidée" }).waitFor();
  await projectNav.locator("summary", { hasText: "Définir" }).click();
  assert.match(await page.getByTestId("overview-tiles").innerText(), /Pas de plan[\s\S]*pas encore fait[\s\S]*aucune pour l'instant/);
  assert.match(await page.getByTestId("project-tabs").innerText(), /Exigences[\s\S]*Plans et exécutions[\s\S]*Équipe/);
  await page.getByTestId("section-map").getByRole("link", { name: "Demandes de prix (RFQ)" }).waitFor();
  await page.getByTestId("project-tabs").getByRole("link", { name: /^Exigences/ }).click();
  await page.waitForURL(/tab=requirements/);
  assert.match(await page.getByTestId("req-page").innerText(), /Aucune sur 0 ne correspond/);
  await page.goto(`${BASE}/projects/${project.id}`);
  console.log("✓ a French browser gets French straight away: menu, project menu, walkthrough, page language");
  await shot(page, "01-overview-fr");

  // The "?" summary is French too, and opens the French topic.
  const tip = page.getByTestId("help-tip-getting-started");
  await tip.hover();
  assert.match(await tip.getByRole("tooltip").innerText(), /Cinq courtes étapes/);

  // Guided set-up in French: titles, labels, buttons; saving still works.
  await walk.getByRole("link", { name: "Dites-nous ce que vous voulez fabriquer →" }).click();
  await page.waitForURL(/setup\?step=1$/);
  assert.match(await page.getByTestId("setup-step").innerText(), /Étape 1 sur 5/i);
  await page.getByLabel("Project description").fill("Ardoise de clap à écran tactile pour les tournages.");
  await page.getByLabel("Appareil portatif", { exact: true }).check();
  await page.getByRole("button", { name: "Enregistrer et continuer →" }).click();
  await page.waitForURL(/step=2/);
  assert.match(await page.getByTestId("setup-step").innerText(), /Montrez à quoi il devrait ressembler/);
  assert.match(await page.getByTestId("readiness").innerText(), /éléments sur 11 remplis/);
  // The save notice and the upload box are French too.
  assert.match(await page.locator("p.banner-notice").innerText(), /Projet enregistré\.|Informations enregistrées\./);
  const picker = page.getByTestId("file-picker").first();
  for (const name of ["Choisir des fichiers", "Choisir un dossier"]) await picker.getByRole("button", { name }).waitFor();
  assert.match(await picker.innerText(), /ou glissez ici des fichiers et des dossiers/);
  await page.getByRole("button", { name: "Ajouter les références" }).waitFor();
  console.log("✓ the guided set-up is French and saves");
  await shot(page, "02-setup-fr");

  // Help in French; every French topic page opens.
  await main.getByRole("link", { name: "Aide" }).click();
  await page.waitForURL(/\/help$/);
  assert.match(await page.getByTestId("page-intro").innerText(), /Des réponses simples/);
  await page.getByLabel("Chercher dans l'aide").fill("routeur cuivre");
  await page.getByRole("button", { name: "Chercher" }).click();
  await page.waitForURL(/q=/);
  assert.deepEqual(await page.getByTestId("help-topics").locator("li strong").allInnerTexts(), ["Les essais d'une étape (attempts)"]);
  await page.goto(`${BASE}/help`);
  const hrefs = await page.getByTestId("help-topics").locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.equal(hrefs.length, 24, "every topic is translated");
  for (const h of hrefs) assert.equal((await page.request.get(`${BASE}${h}`)).status(), 200, h);
  await page.goto(`${BASE}/help/attempts`);
  assert.match(await page.getByTestId("page-intro").innerText(), /Un essai est une tentative complète/);
  console.log(`✓ help is French: search, ${hrefs.length} topics, all open`);
  await shot(page, "03-help-fr");

  // Choosing English switches everything back, and the choice is remembered over the browser's language.
  await page.getByTestId("language").selectOption("en");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Help" }).waitFor();
  assert.match(await page.getByTestId("page-intro").innerText(), /one complete try at a step/);
  await page.goto(`${BASE}/projects/${project.id}`);
  assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
  assert.match(await page.getByTestId("walkthrough").innerText(), /Step 2 of 5[\s\S]*Show what it should look like/i);
  console.log("✓ choosing English switches back and is remembered");

  await page.getByTestId("language").selectOption("fr");
  await page.getByRole("navigation", { name: "Principal" }).waitFor();
  assert.match(await page.getByTestId("walkthrough").innerText(), /Étape 2 sur 5/i);
  console.log("✓ choosing Français switches again");
  // The plan pages in French: an approved one-step plan, its version page and the plan at a glance.
  await api.from("requirements").insert([{ project_id: project.id, ref_code: "REQ-PWR-001", kind: "power", priority: "must",
    text: "The slate shall run a full 12 hour shooting day from one 1S Li-ion pack." }]);
  const { data: planId } = await api.rpc("create_plan_version", { p_project_id: project.id, p_payload: { summary: "Power design.", tasks: [
    { key: "power-budget", title: "Power tree and budget", discipline: "power", requirement_refs: ["REQ-PWR-001"],
      acceptance_tests: [{ id: "AT1", description: "Power budget passes the calculator", method: "validation", validationKind: "power_budget" }] },
  ] } });
  await api.rpc("submit_plan", { p_plan_id: planId });
  await api.rpc("decide_plan", { p_plan_id: planId, p_approve: true, p_note: null });
  await page.goto(`${BASE}/projects/${project.id}/plans/${planId}`);
  const planText = await page.locator("main").innerText();
  for (const re of [/En usage : c'est le plan que suit le travail/, /Les étapes, phase par phase/, /Lancer le travail/, /Alimentation et batterie/, /Décisions sur ce plan/])
    assert.match(planText, re);
  await page.getByLabel("À quelle fréquence vous demander").waitFor();
  await page.goto(`${BASE}/projects/${project.id}/plan`);
  assert.match(await page.locator("main").innerText(), /Plan v1[\s\S]*1 étape · 0 terminée[\s\S]*Changements[\s\S]*Aucun changement depuis le premier plan/);
  console.log("✓ the plan pages are French");
  await shot(page, "04-plan-fr");

  // A run of that plan, in French: its page, the list of runs and the side menu.
  const { data: runId } = await api.rpc("authorize_run", { p_plan_id: planId, p_mode: "guided", p_max_ai_spend_usd: 5, p_max_compute_spend_usd: 1, p_name: null });
  await page.goto(`${BASE}/projects/${project.id}/runs/${runId}`);
  const runText = await page.locator("main").innerText();
  for (const re of [/Exécution 1/, /Comment fonctionne cette exécution/, /Votre accord[\s\S]*demandé pour chaque résultat/, /Dépenses/, /Parler à l'agent de conception/, /Étapes de ce plan \(1\)/i])
    assert.match(runText, re);
  await page.goto(`${BASE}/projects/${project.id}/runs`);
  assert.match(await page.locator("main").innerText(), /Exécutions[\s\S]*Chaque exécution suit un plan approuvé[\s\S]*Exécution 1/);
  console.log("✓ the run pages are French");
  await shot(page, "05-run-fr");

  // The workspace in French: progress strip, chat, viewer tabs and the checklist.
  await page.goto(`${BASE}/projects/${project.id}/workspace`);
  assert.match(await page.getByTestId("flow").innerText(), /Données[\s\S]*Concept[\s\S]*Plan[\s\S]*v1 en usage[\s\S]*Exécution de conception[\s\S]*Dossier fabricant/);
  const wsText = await page.locator("main").textContent();
  for (const re of [/Agent de conception/, /Voir la conception/, /Activité de l'agent/, /Concept et gel de la conception/, /Fabrication et validation/, /Aucun essai sur une unité réelle/])
    assert.match(wsText, re);
  for (const name of ["Fichiers", "Schéma électrique", "Circuit imprimé", "Vue 3D", "Concepts"])
    await page.getByRole("navigation", { name: "Vues de la conception" }).getByRole("link", { name, exact: true }).waitFor();
  await page.getByRole("button", { name: "Envoyer" }).waitFor();
  await page.getByPlaceholder("Posez une question sur le projet…").waitFor();
  console.log("✓ the workspace is French");
  await shot(page, "06-workspace-fr");

  // Questions and To do in French (a question and a file to get, as finished work would raise them).
  assert.ifError((await admin.from("project_questions").insert({ project_id: project.id, question: "Which markets will you sell in first?",
    why: "It decides which radio certifications to plan for.", recommendation: "US only", options: ["US only", "US and EU"] })).error);
  assert.ifError((await admin.from("owner_file_tasks").insert({ project_id: project.id, kind: "3d_model", mpn: "GS-12-1404", manufacturer: "Amphenol FCI",
    title: "Get the 3D model (STEP file) for GS-12-1404 by Amphenol FCI", why: "J4 (display connector): exact casing fit." })).error);
  await page.goto(`${BASE}/projects/${project.id}/questions`);
  const qText = await page.locator("main").textContent();
  for (const re of [/Questions pour vous/, /1 question ouverte venant de 1 étape/, /Pourquoi c'est important :/, /★ Recommandé/, /J'ai une question à ce sujet/, /Choisissez-en un\./])
    assert.match(qText, re);
  await page.getByRole("button", { name: "Utiliser la recommandation" }).click();
  await page.getByTestId("all-answered").getByText("✓ Toutes les questions ont une réponse.").waitFor();
  assert.equal(await page.locator("p.banner-notice").innerText(), "Enregistré : les prochaines étapes suivront votre réponse.");
  const toast = page.getByTestId("toast");
  if (await toast.count()) assert.equal(await toast.getAttribute("data-text"), "Enregistré : les prochaines étapes suivront votre réponse.");
  assert.match(await page.getByTestId("live-strip").innerText(), /Exécution 1 en cours[\s\S]*IA 0,00 \$ sur 5 \$[\s\S]*Ouvrir l'exécution/);
  assert.match(await page.getByTestId("answered-questions").textContent(), /Vos réponses \(1\)[\s\S]*Recommandation utilisée/);
  await page.goto(`${BASE}/projects/${project.id}/todo`);
  assert.match(await page.getByTestId("todo-meta").innerText(), /plan v1 · .* · 1 ouvert/);
  const tText = await page.locator("main").textContent();
  for (const re of [/À faire : fichiers à obtenir/, /Modèle 3D \(fichier STEP\)/, /Composant/, /Confié à :/, /Le chercher sur le Web/])
    assert.match(tText, re);
  await page.getByRole("button", { name: "🖨 Imprimer la liste" }).waitFor();
  console.log("✓ the Questions and To do pages are French");
  console.log("Language flow passed.");
} catch (e) {
  if (page && process.env.FAIL_SHOT) await page.screenshot({ path: process.env.FAIL_SHOT, fullPage: true });
  throw e;
} finally {
  await browser.close();
}
