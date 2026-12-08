/**
 * The notices and errors shown in the banner after saving, in other languages. Server actions redirect with the English
 * sentence; the banner looks it up here when the page is shown in another language: first the exact sentence, then the
 * patterns for sentences with numbers or names in them. A sentence not listed is shown as it is (in English), so a
 * missing entry never hides a message. Covers the screens that are translated.
 */
import type { Locale } from "@/lib/locale";

const FR: Record<string, string> = {
  // Set-up and the project
  "Project saved.": "Projet enregistré.",
  "Intake saved.": "Informations enregistrées.",
  "Quantity is a whole number.": "La quantité est un nombre entier.",
  "Target unit cost is a number.": "Le coût unitaire visé est un nombre.",
  "Choose a DOCX, PDF, Markdown or text file.": "Choisissez un fichier DOCX, PDF, Markdown ou texte.",
  "Extract or add requirements before generating a plan.": "Extrayez ou ajoutez des exigences avant de générer un plan.",
  "Unknown role.": "Rôle inconnu.",
  "Invalid status.": "Statut non valide.",

  // Inputs
  "Every document has been extracted. Re-extract one from its row if it changed.": "Chaque document a été extrait. Ré-extrayez-en un depuis sa ligne s'il a changé.",
  "Choose what kind of reference this is.": "Choisissez de quel type de référence il s'agit.",
  "Reference saved.": "Référence enregistrée.",
  "Reference removed.": "Référence retirée.",
  "The plan will build on this prior work.": "Le plan s'appuiera sur ce travail antérieur.",
  "The plan will not use this prior work.": "Le plan n'utilisera pas ce travail antérieur.",
  "Part saved.": "Composant enregistré.",
  "Part removed. Its files are kept under Prior work; remove them there if they are not needed.": "Composant retiré. Ses fichiers restent dans Travail antérieur ; retirez-les là s'ils ne servent plus.",
  "A worker is reading the earlier work. This page updates by itself; the list appears when it is ready.": "Un ordinateur de travail lit le travail antérieur. Cette page se met à jour toute seule ; la liste apparaît quand elle est prête.",
  "Nothing new to read.": "Rien de nouveau à lire.",
  "File attached.": "Fichier joint.",
  "Choose a part, or type the part number.": "Choisissez un composant, ou tapez le numéro de pièce.",

  // Concepts and stages
  "Refinement requested: new variants appear here when they are ready.": "Affinage demandé : les nouvelles variantes apparaissent ici quand elles sont prêtes.",
  "Concepts requested: they appear here when they are ready.": "Concepts demandés : ils apparaissent ici quand ils sont prêts.",
  "Design frozen: recorded as a decision that engineering now works to.": "Conception figée : enregistrée comme une décision que l'ingénierie suit désormais.",
  "Mock-up frozen as the concept: recorded as a decision that engineering now works to.": "Maquette figée comme concept : enregistrée comme une décision que l'ingénierie suit désormais.",
  "Unknown stage.": "Phase inconnue.",
  "Stage gates on: work waits for each stage's sign-off.": "Validation par phase activée : le travail attend la validation de chaque phase.",
  "Stage gates off: runs work through the plan without stopping at stages.": "Validation par phase désactivée : les exécutions suivent le plan sans s'arrêter aux phases.",

  // Plans
  "Task title is required.": "Le titre de l'étape est obligatoire.",
  "Invalid risk level.": "Niveau de risque non valide.",
  "Plan not found.": "Plan introuvable.",
  "The current run is still finishing a step. It has been told to stop: press Approve again in a minute.": "L'exécution en cours termine encore une étape. On lui a demandé de s'arrêter : appuyez de nouveau sur Approuver dans une minute.",
  "Say what needs to change when returning a plan.": "Dites ce qui doit changer quand vous renvoyez un plan.",
  "Choose a supervision mode.": "Choisissez un mode de supervision.",
  "Budgets must be zero or more dollars.": "Les budgets doivent être de zéro dollar ou plus.",
  "Retries per task must be between 0 and 5.": "Les nouveaux essais par étape doivent être entre 0 et 5.",
  "Allow at least one risk level.": "Autorisez au moins un niveau de risque.",
  "The draft was archived: it stays in the plan archive for reference.": "Le brouillon a été archivé : il reste dans les archives des plans pour référence.",
  "Plan approved: it is now the project baseline.": "Plan approuvé : c'est maintenant la référence du projet.",
  "Plan returned to draft.": "Plan remis en brouillon.",
  "New draft created from this plan.": "Nouveau brouillon créé à partir de ce plan.",
  "Run authorized. A worker will pick it up; you can close this page.": "Exécution autorisée. Un ordinateur de travail va la prendre ; vous pouvez fermer cette page.",

  // Runs
  "Paused: running steps finish, then work stops.": "En pause : les étapes en cours se terminent, puis le travail s'arrête.",
  "Resumed.": "Reprise.",
  "Canceled. In-flight work stops at its next checkpoint.": "Annulée. Le travail en cours s'arrête à son prochain point de contrôle.",
  "Unknown action.": "Action inconnue.",
  "Say what needs to change before returning the task.": "Dites ce qui doit changer avant de renvoyer l'étape.",
  "Run not found.": "Exécution introuvable.",
  "Give both budgets in dollars.": "Donnez les deux budgets en dollars.",
  "Write a message first.": "Écrivez d'abord un message.",
  "That step was not found.": "Cette étape est introuvable.",
  "Write the guidance first.": "Écrivez d'abord les consignes.",
  "Approved: outputs committed and downstream tasks unblocked.": "Approuvé : les résultats sont gardés et les étapes suivantes débloquées.",
  "Returned for rework with your note.": "Renvoyé pour être refait avec votre note.",
  "Returned for rework with your note. Anything built on it is redone with the new result.": "Renvoyé pour être refait avec votre note. Ce qui a été construit dessus est refait avec le nouveau résultat.",
  "New run authorized with the same limits.": "Nouvelle exécution autorisée avec les mêmes limites.",
  "Running straight through: results whose checks pass are approved automatically.": "Exécution d'un trait : les résultats dont les vérifications réussissent sont approuvés automatiquement.",
  "Stopping for approvals again.": "Arrêt de nouveau pour les accords.",
  "Saved: the step's next attempt will follow your guidance. Continue the run when you are ready.": "Enregistré : le prochain essai de l'étape suivra vos consignes. Continuez l'exécution quand vous êtes prêt.",
  "Sent.": "Envoyé.",
  "Guidance saved: the step's next attempt follows it.": "Consignes enregistrées : le prochain essai de l'étape les suit.",
  "Saved for later: continuing the run leaves it alone until you bring it back.": "Gardé pour plus tard : continuer l'exécution le laisse de côté jusqu'à ce que vous le rameniez.",
  "On hold: the steps after it carry on without its result. Press “Do it now” under On hold when it can be done.": "En attente : les étapes suivantes continuent sans son résultat. Appuyez sur « Le faire maintenant » sous En attente quand ce sera possible.",
  "This run is already going.": "Cette exécution est déjà en cours.",
  "Restarted: this run picks up where it stopped.": "Relancée : cette exécution reprend là où elle s'était arrêtée.",
  "Queued: the run that is going picks it up next.": "En file : l'exécution en cours le prend ensuite.",
  "Queued, and the run is going again.": "En file, et l'exécution repart.",
  "Brought back: it is in the list again.": "Ramené : il est de nouveau dans la liste.",

  // Workspace
  "That message has no plan change to draft.": "Ce message n'a pas de changement de plan à préparer.",
  "There is no plan to change yet.": "Il n'y a pas encore de plan à changer.",
  "Say what needs to change before returning the work.": "Dites ce qui doit changer avant de renvoyer le travail.",
  "No approved plan.": "Aucun plan approuvé.",
  "This change was already drafted.": "Ce changement a déjà été préparé.",
  "Approved. The team's next steps are unblocked.": "Approuvé. Les étapes suivantes de l'équipe sont débloquées.",
  "Returned to the team with your note.": "Renvoyé à l'équipe avec votre note.",
  "Returned to the team with your note. Anything built on it is redone with the new result.": "Renvoyé à l'équipe avec votre note. Ce qui a été construit dessus est refait avec le nouveau résultat.",
  "Marked as not needed: the plan stays as it is.": "Marqué comme pas nécessaire : le plan reste tel quel.",
  "Carrying on with the current plan: the work has resumed.": "On continue avec le plan actuel : le travail a repris.",
  "Nothing was paused for this message.": "Rien n'a été mis en pause pour ce message.",

  // Questions and To do
  "Write your answer first, or pick one of the choices.": "Écrivez d'abord votre réponse, ou choisissez une des options.",
  "Type what you would like to know first.": "Tapez d'abord ce que vous voulez savoir.",
  "That question was not found.": "Cette question est introuvable.",
  "This question has no choices to explain; ask about it instead.": "Cette question n'a pas de choix à expliquer ; posez plutôt une question à son sujet.",
  "This is what VX Design recommends, so the work already follows it: nothing changes.": "C'est ce que VX Design recommande, donc le travail le suit déjà : rien ne change.",
  "Question set aside.": "Question mise de côté.",
  "Saved: the next steps will follow your answer.": "Enregistré : les prochaines étapes suivront votre réponse.",
  "Answered below the question.": "Réponse sous la question.",
  "Each choice now says what it leads to.": "Chaque choix dit maintenant à quoi il mène.",
};

const FR_PATTERNS: [RegExp, (...m: string[]) => string][] = [
  [/^Give your OK to "(.*)" first: this result was built on it\.$/s, (_, t) => `Donnez d'abord votre accord à « ${t} » : ce résultat a été construit dessus.`],
  [/^Extracted (\d+) requirement\(s\) from (\d+) document\(s\)\.(.*)$/s, (_, r, d, rest) => `${r} exigence(s) extraite(s) de ${d} document(s).${rest}`],
  [/^Found (\d+) part\(s\): (.*)$/s, (_, n, rest) => `${n} composant(s) trouvé(s) : ${rest}`],
  [/^Attached (\d+) file\(s\) to their parts\.$/, (_, n) => `${n} fichier(s) joint(s) à leurs composants.`],
  [/^Budget raised to \$(\S+) AI and \$(\S+) compute(; the run continues\.|\.)$/, (_, a, c, end) => `Budget relevé à ${a} $ pour l'IA et ${c} $ pour le calcul${end === "." ? "." : " ; l'exécution continue."}`],
  [/^The run continues straight through: results whose checks pass are approved automatically\.(.*)$/s, (_, rest) => `L'exécution continue d'un trait : les résultats dont les vérifications réussissent sont approuvés automatiquement.${rest}`],
  [/^The run continues\.(.*)$/s, (_, rest) => `L'exécution continue.${rest}`],
  [/^The work of this plan is already going here, in Run (\d*)\.$/, (_, n) => `Le travail de ce plan est déjà en cours ici, dans l'exécution ${n}.`],
  [/^Restarted: this run picks up where it stopped\. (.+) was stopped so this one could work \(its finished work is kept\)\.$/, (_, r) => `Relancée : cette exécution reprend là où elle s'était arrêtée. ${r} a été arrêtée pour lui laisser la place (son travail terminé est gardé).`],
  [/^Queued: Run (\d*) \(the run that is going\) picks it up next\.$/, (_, n) => `En file : l'exécution ${n} (celle en cours) le prend ensuite.`],
  [/^Plan v(\d+) drafted with the change: check what changes below, then approve it \(one click\)\. Nothing changes until you do\.$/, (_, v) => `Plan v${v} préparé avec le changement : vérifiez ce qui change ci-dessous, puis approuvez-le (un clic). Rien ne change avant.`],
  [/^(\d+) result\(s\) approved; the work continues\.(?: Held for a closer look: (.*)\.)?$/s, (_, n, held) => `${n} résultat(s) approuvé(s) ; le travail continue.${held ? ` Gardé(s) pour un examen plus attentif : ${held}.` : ""}`],
  [/^Saved "(.*)"\.$/, (_, t) => `« ${t} » enregistré.`],
  [/^Not submitted yet: the agent found (\d+) difference\(s\) between this plan and the concepts or mock-ups\..*$/s, (_, n) => `Pas encore soumis : l'agent a trouvé ${n} différence(s) entre ce plan et les concepts ou maquettes. Lisez-les dans la discussion (en bas à droite, ou l'Espace de travail), puis appuyez sur « Oui, mettre le plan à jour » pour les corriger, ou soumettez de nouveau pour continuer tel quel.`],
  [/^Not approved yet: the design agent found (\d+) difference\(s\) with your concepts and mock-ups\..*$/s, (_, n) => `Pas encore approuvé : l'agent de conception a trouvé ${n} différence(s) avec vos concepts et maquettes. Elles sont listées en haut de cette page : approuvez quand même, ou corrigez-les dans une nouvelle version.`],
  [/^Plan v(\d+) approved: it is the plan in use now\. Start the run below when you are ready\.$/, (_, v) => `Plan v${v} approuvé : c'est maintenant le plan en usage. Lancez l'exécution ci-dessous quand vous êtes prêt.`],
  [/^Plan v(\d+) approved and its run started\. Finished steps that did not change are reused\.$/, (_, v) => `Plan v${v} approuvé et son exécution lancée. Les étapes terminées qui n'ont pas changé sont réutilisées.`],
  [/^(\d+) task\(s\) will run again in the next run\.$/, (_, n) => `${n} étape(s) seront refaites à la prochaine exécution.`],
  [/^(\d+) recommendation\(s\) accepted\. You can change any answer below\.$/, (_, n) => `${n} recommandation(s) acceptée(s). Vous pouvez changer n'importe quelle réponse ci-dessous.`],
  [/^The steps after your answer follow "(.*)" instead of the recommendation; earlier finished work stays as it is\.$/s, (_, o) => `Les étapes après votre réponse suivent « ${o} » au lieu de la recommandation ; le travail déjà terminé reste tel quel.`],
  // What each file in an upload box came to (the file name first).
  [/^(.+): (\d+) sections$/, (_, f, n) => `${f} : ${n} section${Number(n) > 1 ? "s" : ""}`],
  [/^(.+): attached$/, (_, f) => `${f} : joint`],
  [/^(.+): added$/, (_, f) => `${f} : ajouté`],
  [/^(.+): the file did not arrive; choose it again\.$/, (_, f) => `${f} : le fichier n'est pas arrivé ; choisissez-le de nouveau.`],
  [/^(.+): (\d+) file\(s\) unpacked(.*)$/s, (_, f, n, rest) => `${f} : ${n} fichier(s) décompressé(s)${rest.replace("; not stored: ", " ; non gardés : ")}`],
  [/^(.+): no datasheets or 3D models inside(.*)$/s, (_, f, rest) => `${f} : aucune fiche technique ni modèle 3D à l'intérieur${rest}`],
  [/^(.+): stored, but not attached to the part \((.*)\)$/s, (_, f, why) => `${f} : gardé, mais pas joint au composant (${why})`],
  [/^Brought back\. (.*)$/s, (_, rest) => `Ramené. ${translateNotice(rest, "fr")}`],
];

/** The banner text in a language: the translation when one is known, else the text as it is. */
export function translateNotice(text: string, locale: Locale): string {
  if (locale === "en") return text;
  const exact = FR[text];
  if (exact) return exact;
  for (const [re, fn] of FR_PATTERNS) {
    const m = re.exec(text);
    if (m) return fn(...m.map((x) => x ?? ""));
  }
  return text;
}
