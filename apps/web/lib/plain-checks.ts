/**
 * VX Design's checks in plain language, for people who are not electrical engineers: what was checked, and whether it
 * passed, passed with notes, or needs attention. The engineering wording stays available behind "details".
 */
import type { Locale } from "@/lib/locale";

export interface CheckRow { kind: string; result: string; summary: string }
export type Verdict = "passed" | "notes" | "attention" | "none";

const PASS: Record<string, string> = {
  erc: "The circuit passes the electrical rules check: nothing is left unconnected or wired against its type.",
  drc: "The circuit board passes the design rules check: spacing, sizes and connections are within what a board maker can build.",
  footprint_check: "Every part exists in the standard parts library and fits its place on the board.",
  bom_check: "Part numbers and ratings were checked against the manufacturers' datasheets.",
  fit_check: "The parts fit inside the enclosure with the clearances needed.",
  dfm: "The manufacturing files were read back independently and match the design.",
  power_budget: "The power budget adds up: every supply can deliver what it feeds.",
  acceptance_test: "The engineering write-up answers every requirement it covers.",
  simulation: "The calculation or simulation meets the requirement.",
};
const NOTE: Record<string, string> = {
  erc: "The electrical rules check passed with minor notes (normal on a first draft; no errors).",
  drc: "The design rules check passed with minor notes (no errors).",
  footprint_check: "Every part is in the library; a few use a close-fitting standard footprint.",
  bom_check: "Some part numbers could not be fully confirmed from datasheets yet; sourcing checks them again with live distributor data.",
  fit_check: "The parts fit, with some tight spots noted in the report.",
  dfm: "The manufacturing files match, with notes for the board maker.",
  acceptance_test: "The write-up covers the work; some points are left open for a later step (listed in it).",
  simulation: "The calculation passed with notes.",
};
const FAIL: Record<string, string> = {
  erc: "The electrical rules check found errors in the circuit.",
  drc: "The board has design rule errors a board maker would reject.",
  footprint_check: "Some parts are missing from the library or do not fit their place on the board.",
  bom_check: "Some parts do not match their datasheets.",
  fit_check: "Something does not fit inside the enclosure.",
  dfm: "The manufacturing files do not match the design.",
  acceptance_test: "The write-up does not answer some requirements.",
  simulation: "A calculation shows a requirement is not met.",
  power_budget: "A supply cannot deliver what it feeds.",
};

const FR_PASS: Record<string, string> = {
  erc: "Le circuit réussit la vérification des règles électriques : rien n'est laissé non connecté ni câblé contre son type.",
  drc: "Le circuit imprimé réussit la vérification des règles de conception : espacements, tailles et connexions sont dans ce qu'un fabricant de cartes peut faire.",
  footprint_check: "Chaque composant existe dans la bibliothèque standard et trouve sa place sur la carte.",
  bom_check: "Les numéros de pièce et les caractéristiques ont été vérifiés avec les fiches techniques des fabricants.",
  fit_check: "Les composants tiennent dans le boîtier avec les dégagements nécessaires.",
  dfm: "Les fichiers de fabrication ont été relus de façon indépendante et correspondent à la conception.",
  power_budget: "Le bilan d'alimentation tient : chaque alimentation peut fournir ce qu'elle alimente.",
  acceptance_test: "Le document d'ingénierie répond à chaque exigence qu'il couvre.",
  simulation: "Le calcul ou la simulation respecte l'exigence.",
};
const FR_NOTE: Record<string, string> = {
  erc: "La vérification des règles électriques est réussie avec des remarques mineures (normal pour un premier jet ; aucune erreur).",
  drc: "La vérification des règles de conception est réussie avec des remarques mineures (aucune erreur).",
  footprint_check: "Chaque composant est dans la bibliothèque ; quelques-uns utilisent une empreinte standard très proche.",
  bom_check: "Certains numéros de pièce n'ont pas encore pu être entièrement confirmés par les fiches techniques ; l'approvisionnement les revérifie avec les données en direct des distributeurs.",
  fit_check: "Les composants tiennent, avec quelques endroits serrés notés dans le rapport.",
  dfm: "Les fichiers de fabrication correspondent, avec des remarques pour le fabricant de cartes.",
  acceptance_test: "Le document couvre le travail ; certains points restent ouverts pour une étape suivante (listés dedans).",
  simulation: "Le calcul est réussi avec des remarques.",
};
const FR_FAIL: Record<string, string> = {
  erc: "La vérification des règles électriques a trouvé des erreurs dans le circuit.",
  drc: "La carte a des erreurs de règles de conception qu'un fabricant refuserait.",
  footprint_check: "Certains composants manquent dans la bibliothèque ou ne trouvent pas leur place sur la carte.",
  bom_check: "Certains composants ne correspondent pas à leur fiche technique.",
  fit_check: "Quelque chose ne tient pas dans le boîtier.",
  dfm: "Les fichiers de fabrication ne correspondent pas à la conception.",
  acceptance_test: "Le document ne répond pas à certaines exigences.",
  simulation: "Un calcul montre qu'une exigence n'est pas respectée.",
  power_budget: "Une alimentation ne peut pas fournir ce qu'elle alimente.",
};

export function plainCheck(c: CheckRow, locale: Locale = "en"): { level: "pass" | "note" | "fail"; text: string } {
  const level = c.result === "pass" ? "pass" : c.result === "warning" ? "note" : "fail";
  const f = locale === "fr";
  const table = level === "pass" ? (f ? FR_PASS : PASS) : level === "note" ? (f ? FR_NOTE : NOTE) : (f ? FR_FAIL : FAIL);
  const short = c.summary.replace(/^Reused from v\d+ \([^)]*\): /, "").replace(/\s+/g, " ").slice(0, 160);
  const [ok, note, bad] = f ? ["Vérifié : ", "Remarque : ", "Problème : "] : ["Checked: ", "Note: ", "Problem: "];
  return { level, text: table[c.kind] ?? `${level === "pass" ? ok : level === "note" ? note : bad}${short}` };
}

export function verdict(checks: CheckRow[], locale: Locale = "en"): { verdict: Verdict; label: string } {
  const f = locale === "fr";
  if (!checks.length) return { verdict: "none", label: f ? "Aucune vérification automatique ne s'applique à cette étape : c'est une décision écrite à lire" : "No automatic checks apply to this step: it is a written decision for you to read" };
  const fails = checks.filter((c) => c.result === "fail" || c.result === "error").length;
  const notes = checks.filter((c) => c.result === "warning").length;
  const k = checks.length;
  if (fails) return { verdict: "attention", label: f ? `À regarder : ${fails} vérification${fails > 1 ? "s" : ""} sur ${k} ${fails > 1 ? "n'ont" : "n'a"} pas réussi` : `Needs attention: ${fails} of ${k} checks did not pass` };
  if (notes) return { verdict: "notes", label: f ? `Réussi : ${k > 1 ? `les ${k} vérifications ont réussi` : "la vérification a réussi"}, ${notes} avec remarques` : `Passed: all ${k} checks passed, ${notes} with notes` };
  return { verdict: "passed", label: f ? `Réussi : ${k > 1 ? `les ${k} vérifications ont réussi` : "la vérification a réussi"}` : `Passed: all ${k} checks passed` };
}
