import Link from "next/link";
import { notFound } from "next/navigation";
import { HelpBody } from "@/components/Help";
import { help, helpTopic } from "@/lib/help";
import { getLocale } from "@/lib/i18n";


/** One help topic: its one-sentence summary first, then the detail. */
export default async function HelpTopicPage({ params }: { params: Promise<{ topic: string }> }) {
  const locale = await getLocale();
  const { topics: HELP, text: HELP_TEXT } = help(locale);
  const id = (await params).topic;
  const t = helpTopic(id, locale) ?? helpTopic(id, "en");
  if (!t) notFound();
  const others = HELP.filter((x) => x.group === t.group && x.id !== t.id);
  const see = (t.see ?? []).map((x) => helpTopic(x, locale)).filter((x) => !!x);
  return (
    <main className="help">
      <p className="crumbs"><Link href="/help">{HELP_TEXT.title}</Link> / {t.group}</p>
      <h1>{t.title}</h1>
      <p className="page-intro" data-testid="page-intro">{t.summary}</p>
      <article className="card help-body" data-testid="help-body"><HelpBody blocks={t.body} /></article>
      {(see.length > 0 || others.length > 0) && <>
        <h2>{HELP_TEXT.seeAlso}</h2>
        <ul className="help-list">{[...see, ...others.filter((o) => !see.includes(o))].map((x) => (
          <li key={x!.id}><Link href={`/help/${x!.id}`}><strong>{x!.title}</strong></Link><span className="muted small">{x!.summary}</span></li>
        ))}</ul>
      </>}
      <p className="small muted">{HELP_TEXT.stillStuck} <Link href="/help">{HELP_TEXT.all}</Link></p>
    </main>
  );
}
