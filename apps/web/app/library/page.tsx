import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getLocale } from "@/lib/i18n";
import { localeTag } from "@/lib/plan-card-words";

/**
 * The VX Design parts library: datasheets, 3D models, drawings and KiCad files that projects attached to their parts,
 * shared with every user (files marked NDA stay in their project). It shows the part, the maker and the file, never which
 * project or person it came from.
 */
const KIND: Record<string, string> = { datasheet: "Datasheet", model_3d: "3D model", drawing: "Drawing", other: "KiCad file" };

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const { supabase } = await requireUser();
  const tag = localeTag(await getLocale());
  const { data, error } = await supabase.rpc("parts_library", { p_query: q.trim() || null, p_exclude: null, p_limit: 500 });
  const rows = (data ?? []) as { id: string; mpn: string; manufacturer: string | null; kind: string; filename: string; size_bytes: number | null; added_at: string }[];
  const byPart = new Map<string, typeof rows>();
  for (const r of rows) { const k = `${r.mpn}|${r.manufacturer ?? ""}`; byPart.set(k, [...(byPart.get(k) ?? []), r]); }
  return (
    <main>
      <p className="crumbs"><Link href="/projects">Projects</Link> /</p>
      <h1>Parts library</h1>
      <p className="muted">Datasheets, 3D models, drawings and KiCad files for parts, shared by every VX Design project so each part&apos;s files are
        found once. Files a project marks as under NDA stay in that project. A part&apos;s files show here without the project or person they came from.
        To use a file in a project, choose <strong>Use it</strong> on that project&apos;s To do list, or download it here.</p>
      <form className="row card" role="search">
        <input name="q" defaultValue={q} placeholder="Part number, maker or file name" aria-label="Search the parts library" style={{ flex: 1 }} />
        <button className="btn btn-primary" type="submit">Search</button>
      </form>
      {error && <p className="error-text">{error.message}</p>}
      {!rows.length ? <p className="card">{q ? "Nothing in the library matches that yet." : "The library is empty so far: part files uploaded from now on go into it."}</p> : (
        <div className="card">
          <p className="small muted">{byPart.size} part(s), {rows.length} file(s){rows.length >= 500 ? " (the first 500: search to narrow)" : ""}</p>
          <table className="table">
            <thead><tr><th>Part</th><th>Maker</th><th>Files</th></tr></thead>
            <tbody>{[...byPart.values()].map((files) => (
              <tr key={files[0]!.id}>
                <td className="mono">{files[0]!.mpn}</td>
                <td>{files[0]!.manufacturer ?? ""}</td>
                <td><ul className="plain small">{files.map((f) => (
                  <li key={f.id}><span className="pill small">{KIND[f.kind] ?? f.kind}</span> <a href={`/library/file/${f.id}`}>{f.filename}</a>
                    <span className="muted"> · {f.size_bytes ? `${(f.size_bytes / 1048576).toFixed(1)} MB · ` : ""}{new Date(f.added_at).toLocaleDateString(tag)}</span></li>))}</ul></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </main>
  );
}
