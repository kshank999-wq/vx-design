import Link from "next/link";
import { HELP, HELP_GROUPS, HELP_TEXT, searchHelp } from "@/lib/help";

export const metadata = { title: "Help · VX Design" };

/** All help topics by group, with a search. */
export default async function HelpPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim();
  const found = q ? searchHelp(q) : HELP;
  return (
    <main className="help">
      <h1>{HELP_TEXT.title}</h1>
      <p className="page-intro" data-testid="page-intro">{HELP_TEXT.intro}</p>
      <form method="get" className="row filters" role="search">
        <input name="q" defaultValue={q} placeholder={HELP_TEXT.search} aria-label={HELP_TEXT.search} style={{ flex: 1, minWidth: 200 }} />
        <button className="btn" type="submit">{HELP_TEXT.searchButton}</button>
        {q && <Link className="btn btn-link" href="/help">{HELP_TEXT.all}</Link>}
      </form>
      {q && !found.length && <p className="muted" data-testid="help-none">{HELP_TEXT.noMatch(q)}</p>}
      <div className="help-groups" data-testid="help-topics">
        {HELP_GROUPS.map((g) => {
          const ts = found.filter((t) => t.group === g);
          return ts.length ? (
            <section key={g} className="card">
              <h2>{g}</h2>
              <ul className="help-list">{ts.map((t) => (
                <li key={t.id}><Link href={`/help/${t.id}`}><strong>{t.title}</strong></Link><span className="muted small">{t.summary}</span></li>
              ))}</ul>
            </section>
          ) : null;
        })}
      </div>
      <p className="small muted">{HELP_TEXT.stillStuck}</p>
    </main>
  );
}
