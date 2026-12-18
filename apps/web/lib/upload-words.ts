/**
 * The words of the upload boxes (several files or a folder, the single staged file field, and the file picker). Safe to
 * import from client components.
 */
import type { Locale } from "@/lib/locale";

const mb = (bytes: number) => (bytes / 1048576).toFixed(1);

export const en = {
  // File picker
  chooseFiles: "Choose files",
  pickFolder: "Pick a folder",
  chooseFolder: "Choose a folder",
  orDrag: "or drag files and folders here",
  filesN: (n: number): string => `${n} file(s)`,
  fromFolders: (n: number): string => ` from ${n} folder(s)`,
  clear: "Clear",
  list: "List",

  // Several files
  noneOfType: (n: number, types: string): string => `None of the ${n} file(s) is a type this box takes (${types}).`,
  chooseFirst: "Choose files or a folder first.",
  waiting: (name: string): string => `${name}: waiting…`,
  leftOut: (n: number): string => `${n} file(s) of other types left out`,
  looksCad: (name: string): string => `${name}: this looks like a Flux or CAD export, not a specification. Add it under 4. Prior work (Import existing designs).`,
  notSpec: (name: string): string => `${name}: specifications must be Word (.docx), PDF, Markdown or text.`,
  uploadingFile: (name: string, bytes: number): string => `${name}: uploading ${mb(bytes)} MB…`,
  couldNotUpload: (name: string, why: string): string => `${name}: could not upload (${why})`,
  checking: (name: string): string => `${name}: checking…`,
  reading: "Reading the datasheets, recording the parts and matching the models…",
  part: "Part",
  kind: "Kind",
  kindLabel: "Reference kind",
  titleOne: "Title (one file only; else the file name)",
  refTitle: "Reference title",
  whatShows: "What it shows (sizes, what to keep, what to change)",
  refNote: "Reference note",
  partNameOne: "Part name (one file only; else the file name)",
  modelPartName: "Model part name",
  frontBezel: "Front bezel",
  priorTitle: "Prior-work title",
  whereFrom: "Where it came from and what state it is in (who made it, which revision, what was finished)",
  priorNote: "Prior-work note",
  pickerLabel: { specification: "Specification files", prior: "Prior-work files", model: "Part model files", partfiles: "Part files", reference: "Reference files" } as Record<string, string>,
  filesFor: (p: string): string => `Files for ${p}`,
  uploading: "Uploading…",
  nda: "These files are under NDA: keep them in this project only",
  ndaHint: "Part files (datasheets, 3D models, drawings, KiCad files) also go into the VX Design parts library, so any project can use them without downloading them again.",
  submit: { specification: "Upload specifications", part: "Attach files", prior: "Add prior-work files", model: "Add part models", partfiles: "Upload and read the files", reference: "Add references" } as Record<string, string>,

  // One staged file
  finishing: "Finishing the upload, then submitting…",
  uploadingMb: (bytes: number): string => `Uploading ${mb(bytes)} MB…`,
  couldNotUploadAgain: (name: string, why: string): string => `Could not upload ${name} (${why}). Check the connection and choose the file again.`,
  couldNotStage: (why: string): string => `Could not stage the file (${why}); it will be sent with the form instead.`,
  ready: "Ready.",
};

export type UploadWords = typeof en;

const fr: UploadWords = {
  chooseFiles: "Choisir des fichiers",
  pickFolder: "Sélectionner un dossier",
  chooseFolder: "Choisir un dossier",
  orDrag: "ou glissez ici des fichiers et des dossiers",
  filesN: (n) => `${n} fichier(s)`,
  fromFolders: (n) => ` de ${n} dossier(s)`,
  clear: "Vider",
  list: "Liste",

  noneOfType: (n, types) => `Aucun des ${n} fichier(s) n'est d'un type que cette zone accepte (${types}).`,
  chooseFirst: "Choisissez d'abord des fichiers ou un dossier.",
  waiting: (name) => `${name} : en attente…`,
  leftOut: (n) => `${n} fichier(s) d'autres types laissé(s) de côté`,
  looksCad: (name) => `${name} : ceci ressemble à un export Flux ou CAO, pas à une spécification. Ajoutez-le sous 4. Travail antérieur (Importer des conceptions existantes).`,
  notSpec: (name) => `${name} : les spécifications doivent être en Word (.docx), PDF, Markdown ou texte.`,
  uploadingFile: (name, bytes) => `${name} : envoi de ${mb(bytes).replace(".", ",")} Mo…`,
  couldNotUpload: (name, why) => `${name} : envoi impossible (${why})`,
  checking: (name) => `${name} : vérification…`,
  reading: "Lecture des fiches techniques, enregistrement des composants et association des modèles…",
  part: "Composant",
  kind: "Type",
  kindLabel: "Type de référence",
  titleOne: "Titre (un seul fichier ; sinon le nom du fichier)",
  refTitle: "Titre de la référence",
  whatShows: "Ce qu'elle montre (dimensions, ce qu'il faut garder, ce qu'il faut changer)",
  refNote: "Note sur la référence",
  partNameOne: "Nom de la pièce (un seul fichier ; sinon le nom du fichier)",
  modelPartName: "Nom de la pièce du modèle",
  frontBezel: "Façade avant",
  priorTitle: "Titre du travail antérieur",
  whereFrom: "D'où il vient et dans quel état il est (qui l'a fait, quelle révision, ce qui était terminé)",
  priorNote: "Note sur le travail antérieur",
  pickerLabel: { specification: "Fichiers de spécification", prior: "Fichiers de travail antérieur", model: "Fichiers de modèles de pièces", partfiles: "Fichiers de composants", reference: "Fichiers de référence" },
  filesFor: (p) => `Fichiers pour ${p}`,
  uploading: "Envoi…",
  nda: "Ces fichiers sont sous NDA : les garder dans ce projet seulement",
  ndaHint: "Les fichiers de pièces (fiches techniques, modèles 3D, plans, fichiers KiCad) vont aussi dans la bibliothèque de pièces VX Design, pour que tout projet puisse s'en servir sans les retélécharger.",
  submit: { specification: "Téléverser les spécifications", part: "Joindre les fichiers", prior: "Ajouter les fichiers de travail antérieur", model: "Ajouter les modèles de pièces", partfiles: "Téléverser et lire les fichiers", reference: "Ajouter les références" },

  finishing: "Fin de l'envoi, puis soumission…",
  uploadingMb: (bytes) => `Envoi de ${mb(bytes).replace(".", ",")} Mo…`,
  couldNotUploadAgain: (name, why) => `Envoi de ${name} impossible (${why}). Vérifiez la connexion et choisissez de nouveau le fichier.`,
  couldNotStage: (why) => `Impossible de préparer le fichier (${why}) ; il sera envoyé avec le formulaire.`,
  ready: "Prêt.",
};

const ALL: Record<Locale, UploadWords> = { en, fr };

/** The upload boxes' words in a language. */
export const uploadWords = (locale: Locale): UploadWords => ALL[locale];
