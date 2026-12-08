/**
 * The workers' log lines, said in plain sentences for the activity feed, in the page's language. Each rule reads one
 * kind of event and its numbers from the stored line, then says it in English or French. Returns null for lines that
 * only matter to engineers (internal sub-steps, stored scratch files, AI calls, which also carry our cost and must never
 * reach a customer). Anything not recognised is shown as written, so nothing important is lost.
 */
import type { Locale } from "./locale";
import { words } from "./words";

export interface PlainLine { text: string; tone: "info" | "progress" | "good" | "problem" }

const n = (s: string | undefined) => Number(s ?? 0);
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** French counts: 0 and 1 take the singular. */
const fplural = (k: number, one: string, many = `${one}s`) => `${k} ${k > 1 ? many : one}`;

type Rule = [RegExp, (m: RegExpMatchArray, fr: boolean, locale: Locale) => PlainLine | null];

const RULES: Rule[] = [
  // Noise: internal sub-steps, scratch files, AI calls (with cost).
  [/^step [\w:-]+: (started|done|reused from checkpoint)$/, () => null],
  [/^stored .+ as scratch version$/, () => null],
  [/^model call \(/, () => null],

  [/^starting attempt (\d+) of /, (m, fr) => ({ text: n(m[1]) > 1 ? (fr ? `Recommencé (essai ${m[1]})` : `Started again (try ${m[1]})`) : (fr ? "Commencé" : "Started"), tone: "info" })],
  [/^resuming attempt (\d+) of .* from checkpoint/, (_, fr) => ({ text: fr ? "Reprise là où le travail s'était arrêté" : "Carried on where it left off", tone: "info" })],
  [/^finished: task is complete/, (_, fr) => ({ text: fr ? "Terminé" : "Finished", tone: "good" })],
  [/^finished: task is awaiting_approval/, (_, fr) => ({ text: fr ? "Terminé : attend votre accord" : "Finished: waiting for your OK", tone: "good" })],
  [/^finished: task is (\w+)/, (m, fr, locale) => ({ text: `${fr ? "Terminé : " : "Finished: "}${words(locale).stepState(m[1]!).toLowerCase()}`, tone: "info" })],
  [/^yielded at checkpoint: an earlier step was sent back/, (_, fr) => ({ text: fr ? "Une étape précédente a été renvoyée : ce travail recommence avec son nouveau résultat" : "An earlier step was sent back, so this starts again with its new result", tone: "info" })],
  [/^yielded at checkpoint/, (_, fr) => ({ text: fr ? "Arrêté ici pour l'instant : l'exécution a été mise en pause ou arrêtée" : "Stopped here for now: the run was paused or stopped", tone: "info" })],

  [/^layout round (\d+): (\d+) problem\(s\) at routing/, (m, fr) => ({ text: fr ? `Circuit imprimé, essai ${m[1]} : ${fplural(n(m[2]), "connexion")} encore à corriger` : `Board design, try ${m[1]}: ${plural(n(m[2]), "connection")} still to fix`, tone: "progress" })],
  [/^layout round (\d+): (\d+) problem\(s\) at drc/, (m, fr) => ({ text: fr ? `Circuit imprimé, essai ${m[1]} : ${fplural(n(m[2]), "problème d'espacement", "problèmes d'espacement")} à corriger` : `Board design, try ${m[1]}: ${plural(n(m[2]), "spacing problem")} to fix`, tone: "progress" })],
  [/^layout round (\d+): (\d+) problem\(s\) at (\w+)/, (m, fr) => ({ text: fr ? `Circuit imprimé, essai ${m[1]} : ${fplural(n(m[2]), "problème")} à corriger` : `Board design, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^layout round (\d+): routed, DRC (\d+) errors/, (m, fr) => ({
    text: n(m[2])
      ? (fr ? `Carte entièrement connectée ; ${fplural(n(m[2]), "problème d'espacement", "problèmes d'espacement")} ${n(m[2]) > 1 ? "restent" : "reste"}` : `Board fully connected; ${plural(n(m[2]), "spacing problem")} left`)
      : (fr ? "Carte entièrement connectée et conforme aux règles du circuit imprimé" : "Board fully connected and passes the layout rules check"),
    tone: n(m[2]) ? "progress" : "good" })],
  [/^laying out (\d+) components/, (m, fr) => ({ text: fr ? `Placement de ${m[1]} composants sur la carte` : `Placing ${m[1]} parts on the board`, tone: "info" })],
  [/^kept the last attempt's board/, (_, fr) => ({ text: fr ? "Dernière carte gardée pour être terminée à la main" : "Kept the last board so it can be finished by hand", tone: "info" })],

  [/^enclosure round (\d+): (\d+) problem\(s\) at fit/, (m, fr) => ({ text: fr ? `Boîtier, essai ${m[1]} : ${fplural(n(m[2]), "problème d'ajustement", "problèmes d'ajustement")} à corriger` : `Casing, try ${m[1]}: ${plural(n(m[2]), "fit problem")} to fix`, tone: "progress" })],
  [/^enclosure round (\d+): (\d+) problem\(s\)/, (m, fr) => ({ text: fr ? `Boîtier, essai ${m[1]} : ${fplural(n(m[2]), "problème")} à corriger` : `Casing, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^no routed board upstream yet/, (_, fr) => ({ text: fr ? "Pas encore de carte terminée : le contour du boîtier a été dessiné avec les dimensions prévues" : "No finished board yet, so the casing outline was drawn from the planned sizes", tone: "info" })],

  [/^design round (\d+): passes/, (_, fr) => ({ text: fr ? "Le schéma électrique réussit ses vérifications" : "The circuit drawing passes its checks", tone: "good" })],
  [/^design round (\d+): (\d+) problem\(s\)/, (m, fr) => ({ text: fr ? `Schéma électrique, essai ${m[1]} : ${fplural(n(m[2]), "problème")} à corriger` : `Circuit drawing, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^component evidence: (\d+) verified, (\d+) partial, (\d+) unverified/, (m, fr) => ({ text: fr ? `Composants vérifiés avec leurs fiches techniques : ${m[1]} confirmés, ${m[2]} en partie, ${m[3]} pas encore` : `Parts checked against their datasheets: ${m[1]} confirmed, ${m[2]} partly, ${m[3]} not yet`, tone: "info" })],
  [/^power tree round (\d+): (\d+) error\(s\)/, (m, fr) => ({
    text: n(m[2])
      ? (fr ? `Alimentation et batterie, essai ${m[1]} : ${fplural(n(m[2]), "problème")} à corriger` : `Power and battery, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`)
      : (fr ? "Le calcul de l'alimentation et de la batterie tient" : "Power and battery calculation works out"),
    tone: n(m[2]) ? "progress" : "good" })],
  [/^analysis round (\d+): computes/, (_, fr) => ({ text: fr ? "Les calculs tiennent" : "The calculations work out", tone: "good" })],
  [/^analysis round (\d+): (\d+)/, (m, fr) => ({ text: fr ? `Calculs, essai ${m[1]} : ${fplural(n(m[2]), "problème")} à corriger` : `Calculations, try ${m[1]}: ${plural(n(m[2]), "problem")} to fix`, tone: "progress" })],
  [/^sourced (\d+) of (\d+) line/, (m, fr) => ({ text: fr ? `Prix et stock trouvés pour ${m[1]} composants sur ${m[2]}` : `Found prices and stock for ${m[1]} of ${m[2]} parts`, tone: n(m[1]) === n(m[2]) ? "good" : "progress" })],

  [/every provider failed/, (_, fr) => ({ text: fr ? "Impossible de chercher certains composants : les services de composants n'ont pas répondu" : "Couldn't look up some parts: the parts services didn't answer", tone: "problem" })],
  [/the reply did not match the expected format/, (_, fr) => ({ text: fr ? "La réponse de l'agent de conception était incomplète ; il réessaie" : "The design agent's answer was incomplete; it tries again", tone: "problem" })],
  [/the model declined/, (_, fr) => ({ text: fr ? "L'agent de conception a refusé de répondre ; il réessaie" : "The design agent declined to answer this; it tries again", tone: "problem" })],
  [/^failed: board layout still has (\d+) problem/, (m, fr) => ({ text: fr ? `Impossible de terminer la carte : ${fplural(n(m[1]), "problème")} après tous les essais` : `Couldn't finish the board: ${plural(n(m[1]), "problem")} left after every try`, tone: "problem" })],
  [/^failed: enclosure still has (\d+) problem/, (m, fr) => ({ text: fr ? `Impossible de terminer le boîtier : ${fplural(n(m[1]), "problème")} après tous les essais` : `Couldn't finish the casing: ${plural(n(m[1]), "problem")} left after every try`, tone: "problem" })],
  // The worker's own reason stays as written (in English).
  [/^failed: (.*)/, (m, fr) => ({ text: `${fr ? "Impossible de terminer : " : "Couldn't finish: "}${m[1]!.slice(0, 140)}`, tone: "problem" })],
  [/^error: (.*)/, (m, fr) => ({ text: `${fr ? "Un problème est survenu : " : "Something went wrong: "}${m[1]!.slice(0, 140)}`, tone: "problem" })],
];

/** Money amounts and model names: costs and suppliers stay internal. */
const INTERNAL = /\$\s?\d|claude-|\btokens?\b/i;

/** The try number in a line ("try 3" / "essai 3"): lines that differ only by it are folded into one. */
export const TRY_NUMBER = /\b(try|essai) \d+/;

export function plainLog(message: string, level: string, locale: Locale = "en"): PlainLine | null {
  const fr = locale === "fr";
  let line: PlainLine | null = null;
  const rule = RULES.find(([re]) => re.test(message));
  if (rule) line = rule[1](message.match(rule[0])!, fr, locale);
  else line = { text: message.slice(0, 160), tone: level === "error" ? "problem" : level === "warn" ? "progress" : "info" };
  if (line && INTERNAL.test(line.text)) {
    return line.tone === "problem"
      ? { text: fr ? "Impossible de terminer cet essai (les détails sont dans le rapport de l'étape)" : "Couldn't finish this try (the details are in the step's report)", tone: "problem" }
      : null;
  }
  return line;
}
