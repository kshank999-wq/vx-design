/**
 * The languages VX Design speaks. English is the source; each other language has its own message files in
 * lib/messages/ (one per screen area, same keys as English, checked by the type system). To add a language: add it here,
 * copy each *.fr.ts message file to *.<code>.ts and translate the strings, and add it to the maps in lib/walkthrough.ts
 * and lib/help.ts.
 */
export const LOCALES = { en: { name: "English", tag: "en-US" }, fr: { name: "Français", tag: "fr-CA" } } as const;
export type Locale = keyof typeof LOCALES;
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "vx-lang";
export const isLocale = (x: unknown): x is Locale => typeof x === "string" && x in LOCALES;

/** The language to use: the saved choice, else the first supported language the browser asks for, else English. */
export function pickLocale(saved: string | undefined, acceptLanguage: string | null): Locale {
  if (isLocale(saved)) return saved;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const code = part.trim().split(";")[0]!.split("-")[0]!.toLowerCase();
    if (isLocale(code)) return code;
  }
  return DEFAULT_LOCALE;
}
