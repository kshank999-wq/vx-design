"use client";
import { createContext, useContext } from "react";
import type { Locale } from "@/lib/locale";

/** The page's language for client components (set once in the root layout from the language cookie). */
const LocaleContext = createContext<Locale>("en");

export function LocaleProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

/** The page's language, in a client component. */
export const useLocale = (): Locale => useContext(LocaleContext);
