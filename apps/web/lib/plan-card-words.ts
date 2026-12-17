/**
 * The words of the plan notices and cards that appear on several screens (new since the plan, plan being made, proposed
 * plan updates). Safe to import from client components: no server-only imports.
 */
import type { Locale } from "@/lib/locale";

export const en = {
  // New since the plan
  newSince: (v: number) => `New since plan v${v}`,
  made: (when: string) => ` (made ${when})`,
  starting: "Starting…",
  update: (v: number) => `Update plan v${v} with these changes`,
  rebuild: "Rebuild from scratch",
  updateNote: "Updating reworks only what these changes affect and keeps the rest.",
  engineerCan: "An engineer can update the plan to take these in.",

  // Plan being made
  updating: (v: number) => `Updating plan v${v} with what changed`,
  building: (n: number) => `Building a plan from ${n} requirements`,
  waitingWorker: "Waiting for a worker",
  working: "Working",
  elapsed: "elapsed",
  sent: "Request sent",
  pickedUp: "A worker picks it up",
  reworking: "Reworking the affected tasks and checking the whole plan",
  planning: "Planning every requirement and checking the plan",
  savedDraft: "Saved as a new draft version",
  quick: "Usually a few minutes: only the changes are planned.",
  slow: "Usually 5 to 15 minutes for a large project.",
  leave: " You can leave this page; the work continues, and this page links to the plan when it is ready.",
  noWorker: (min: number) => `No worker has picked this up after ${min} minutes. Check that the VX worker on your computer is running.`,
  failed: (v: number | null, error: string) => `${v ? `Updating plan v${v}` : "Plan generation"} failed: ${error}`,
  ready: (v: number | null, as: number | string | undefined) => `${v ? `Plan v${v} was updated` : "The plan is ready"}${as ? ` as v${as}` : ""}:`,
  addendumWorking: (v: number) => `Revising and updating plan v${v}`,
  addendumStep: "Working out what is left and a solution for each hold-up",
  addendumFailed: (v: number, error: string) => `Plan v${v} could not be revised and updated: ${error}`,
  addendumReady: (as: string) => `The revised and updated plan is ready as plan v${as}:`,
  openIt: "open it",
  offline: (ago: string) => `No worker is connected (the last one checked in ${ago}), so nothing can pick this up. Start the workers (Docker Desktop on the design computer, or the VX Design app), or cancel it.`,
  waitingFor: (n: number) => `${n} worker${n === 1 ? "" : "s"} connected`,
  cancel: "Cancel", canceling: "Canceling…",
  stopAll: "■ Stop everything", stopping: "Stopping…",
  stopAllHint: "Stop everything cancels the plan being written and every run of this project. Finished work is kept; start again from the plan page or the run page.",

  // Proposed plan updates
  proposals: "Proposed plan updates",
  proposalsText: "Changes the design agent suggested from the chat or from comparing the plan with your concepts. Decide each one here or in the chat: the answer shows everywhere.",
  suggested: (when: string) => `Suggested ${when}`,

  // A proposed change
  add: (title: string) => `Add "${title}"`,
  remove: (key: string | null, title: string) => `Remove ${key} ("${title}")`,
  change: (key: string | null, title: string) => `Change ${key} ("${title}")`,
  differences: (n: number) => `${n} difference(s)`,
  closed: "Proposed plan update",
  declined: "declined, not needed.",
  outOfDate: "out of date:",
  seeV: (v: number | undefined) => `See v${v}`,
  diffsFound: "Differences found",
  approvedIn: (v: number | undefined) => `✓ Approved in plan v${v}.`,
  draftedAs: (v: number | undefined) => `Drafted as plan v${v}. The project owner or an engineer decides.`,
  approvedInLink: "✓ Approved in",
  planV: (v: number | undefined) => `plan v${v}`,
  draftedReview: (v: number | undefined, waiting: boolean) => `Drafted as plan v${v} (${waiting ? "waiting for approval" : "draft"}): review and approve it →`,
  paused: "The work is paused",
  untilDecide: " until you decide.",
  drafting: "Drafting…",
  yes: "✓ Yes, update the plan",
  resuming: "Resuming…",
  carryOn: "No, carry on",
  saving: "Saving…",
  notNeeded: "Not needed",
  yesNote: "\"Yes\" makes a new draft plan version for you to review; nothing changes until you approve it.",
  othersDecide: "The project owner or an engineer decides.",
};

export type PlanCardWords = typeof en;

const fr: PlanCardWords = {
  newSince: (v) => `Nouveau depuis le plan v${v}`,
  made: (when) => ` (fait le ${when})`,
  starting: "Démarrage…",
  update: (v) => `Mettre à jour le plan v${v} avec ces changements`,
  rebuild: "Tout refaire",
  updateNote: "La mise à jour ne retravaille que ce que ces changements touchent et garde le reste.",
  engineerCan: "Un ingénieur peut mettre le plan à jour pour en tenir compte.",

  updating: (v) => `Mise à jour du plan v${v} avec ce qui a changé`,
  building: (n) => `Préparation d'un plan à partir de ${n} exigences`,
  waitingWorker: "En attente d'un ordinateur de travail",
  working: "En cours",
  elapsed: "écoulé",
  sent: "Demande envoyée",
  pickedUp: "Un ordinateur de travail la prend",
  reworking: "Reprise des étapes touchées et vérification de tout le plan",
  planning: "Planification de chaque exigence et vérification du plan",
  savedDraft: "Enregistré comme nouvelle version brouillon",
  quick: "Habituellement quelques minutes : seuls les changements sont planifiés.",
  slow: "Habituellement 5 à 15 minutes pour un gros projet.",
  leave: " Vous pouvez quitter cette page ; le travail continue, et cette page mène au plan quand il est prêt.",
  noWorker: (min) => `Aucun ordinateur de travail ne l'a prise après ${min} minutes. Vérifiez que le VX worker de votre ordinateur fonctionne.`,
  failed: (v, error) => `${v ? `La mise à jour du plan v${v}` : "La préparation du plan"} a échoué : ${error}`,
  ready: (v, as) => `${v ? `Le plan v${v} a été mis à jour` : "Le plan est prêt"}${as ? ` en v${as}` : ""} :`,
  addendumWorking: (v) => `Révision et mise à jour du plan v${v}`,
  addendumStep: "Recensement de ce qui reste et d'une solution pour chaque blocage",
  addendumFailed: (v, error) => `Le plan v${v} n'a pas pu être révisé et mis à jour : ${error}`,
  addendumReady: (as) => `Le plan révisé et mis à jour est prêt, en plan v${as} :`,
  openIt: "l'ouvrir",
  offline: (ago) => `Aucun ordinateur de travail n'est connecté (le dernier s'est signalé il y a ${ago.replace(/ ago$/, "")}) : rien ne peut prendre ceci. Démarrez les ordinateurs de travail (Docker Desktop ou l'app VX Design), ou annulez.`,
  waitingFor: (n) => `${n} ordinateur${n === 1 ? "" : "s"} de travail connecté${n === 1 ? "" : "s"}`,
  cancel: "Annuler", canceling: "Annulation…",
  stopAll: "■ Tout arrêter", stopping: "Arrêt…",
  stopAllHint: "Tout arrêter annule le plan en cours de rédaction et toutes les exécutions du projet. Le travail fini est gardé ; relancez depuis la page du plan ou de l'exécution.",

  proposals: "Mises à jour du plan proposées",
  proposalsText: "Changements suggérés par l'agent de conception depuis la discussion ou en comparant le plan à vos concepts. Décidez de chacun ici ou dans la discussion : la réponse apparaît partout.",
  suggested: (when) => `Suggéré le ${when}`,

  add: (title) => `Ajouter « ${title} »`,
  remove: (key, title) => `Retirer ${key} (« ${title} »)`,
  change: (key, title) => `Modifier ${key} (« ${title} »)`,
  differences: (n) => `${n} différence(s)`,
  closed: "Mise à jour du plan proposée",
  declined: "refusée, pas nécessaire.",
  outOfDate: "périmée :",
  seeV: (v) => `Voir la v${v}`,
  diffsFound: "Différences trouvées",
  approvedIn: (v) => `✓ Approuvée dans le plan v${v}.`,
  draftedAs: (v) => `Rédigée comme plan v${v}. Le propriétaire du projet ou un ingénieur décide.`,
  approvedInLink: "✓ Approuvée dans le",
  planV: (v) => `plan v${v}`,
  draftedReview: (v, waiting) => `Rédigée comme plan v${v} (${waiting ? "en attente d'approbation" : "brouillon"}) : la revoir et l'approuver →`,
  paused: "Le travail est en pause",
  untilDecide: " jusqu'à votre décision.",
  drafting: "Rédaction…",
  yes: "✓ Oui, mettre le plan à jour",
  resuming: "Reprise…",
  carryOn: "Non, continuer",
  saving: "Enregistrement…",
  notNeeded: "Pas nécessaire",
  yesNote: "« Oui » fait une nouvelle version brouillon du plan à revoir ; rien ne change tant que vous ne l'approuvez pas.",
  othersDecide: "Le propriétaire du projet ou un ingénieur décide.",
};

const ALL: Record<Locale, PlanCardWords> = { en, fr };

/** The plan cards' words in a language. */
export const planCardWords = (locale: Locale): PlanCardWords => ALL[locale];

/** The date/time tag for a language (safe on the client). */
export const localeTag = (locale: Locale) => (locale === "fr" ? "fr-CA" : "en-US");
