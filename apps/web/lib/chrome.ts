/** The words of the top bar (menu, sign out, language), in every language. */
import type { Locale } from "@/lib/locale";

const en = { projects: "Projects", knowledge: "Knowledge", partsLibrary: "Parts library", suppliers: "Suppliers", supplierPortal: "Supplier portal", account: "Account",
  help: "Help", download: "Download", admin: "Admin", signOut: "Sign out", language: "Language", home: "VX Design home", main: "Main" };
export type Chrome = typeof en;
const fr: Chrome = { projects: "Projets", knowledge: "Connaissances", partsLibrary: "Bibliothèque de pièces", suppliers: "Fournisseurs", supplierPortal: "Portail fournisseur", account: "Compte",
  help: "Aide", download: "Télécharger", admin: "Admin", signOut: "Se déconnecter", language: "Langue", home: "Accueil VX Design", main: "Principal" };
const ALL: Record<Locale, Chrome> = { en, fr };

export const chrome = (locale: Locale): Chrome => ALL[locale];
