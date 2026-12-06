"use client";
import { useRouter } from "next/navigation";
import { LOCALE_COOKIE, LOCALES, type Locale } from "@/lib/locale";

/** Choose the language; the choice is kept in a cookie for a year and the page redraws in that language. */
export function LanguagePicker({ locale, label }: { locale: Locale; label: string }) {
  const router = useRouter();
  return (
    <select className="lang-pick" aria-label={label} title={label} value={locale} data-testid="language"
      onChange={(e) => {
        document.cookie = `${LOCALE_COOKIE}=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
        document.documentElement.lang = LOCALES[e.target.value as Locale].tag;
        router.refresh();
      }}>
      {(Object.keys(LOCALES) as Locale[]).map((k) => <option key={k} value={k} lang={k}>{LOCALES[k].name}</option>)}
    </select>
  );
}
