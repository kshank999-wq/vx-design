import { getLocale } from "@/lib/i18n";
import { translateNotice } from "@/lib/notice-words";

/** The message after saving (or the error), in the page's language when a translation is known. */
export async function Banner({ error, notice }: { error?: string; notice?: string }) {
  if (!error && !notice) return null;
  const locale = await getLocale();
  if (error) return <p role="alert" className="banner banner-error">{translateNotice(error, locale)}</p>;
  return <p role="status" className="banner banner-notice">{translateNotice(notice!, locale)}</p>;
}
