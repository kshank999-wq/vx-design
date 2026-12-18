import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banner } from "@/components/Banner";
import { PrintButton } from "@/components/PrintButton";
import { SubmitButton } from "@/components/SubmitButton";
import { refreshFileTasks } from "@/components/FileTasks";
import { requireUser } from "@/lib/auth";
import { askAboutItem, checkDuplicates, researchParts, setFileTask, setFileTasks, setReferenceNda, useLibraryFile } from "./actions";
import { answers, groupRequests, partKey, samePart } from "@vx/planning";
import type { Research } from "@/lib/file-research";

/** Looking parts up at the distributors and fetching datasheets can take a minute. */
export const maxDuration = 300;
import { getLocale } from "@/lib/i18n";
import { questionsWords } from "@/lib/questions-words";
import { localeTag } from "@/lib/plan-card-words";
import { OpenTodoUpload, TodoUpload } from "@/components/TodoUpload";
import { DictateButton } from "@/components/VoiceTools";
import { matchUnplacedFiles } from "@/lib/part-file-match";
import { partFileRole } from "@/lib/reference-kinds";


const SEARCH: Record<string, string> = { datasheet: "datasheet pdf", "3d_model": "STEP 3D model download", drawing: "mechanical drawing pdf", other: "" };

/**
 * To do: files the design work needs that manufacturers publish (datasheets, 3D STEP models, drawings). Each item is its
 * own card with what to get, why, where, and who it is assigned to; the page prints as a dated checklist headed with the
 * project and the plan in use, to hand out to people.
 */
/** Web addresses in a piece of text made into links that open in a new tab (a trailing full stop or bracket stays text). */
function linkify(text: string): React.ReactNode[] {
  return text.split(/(https?:\/\/[^\s<>"']+)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    const url = part.replace(/[.,;:)\]]+$/, "");
    return <span key={i}><a href={url} target="_blank" rel="noreferrer">{url}</a>{part.slice(url.length)}</span>;
  });
}

function money(v: number, currency: string): string {
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: v < 1 ? 4 : 2 }).format(v); } catch { return `${v} ${currency}`; }
}

export default async function TodoPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const locale = await getLocale();
  const T = questionsWords(locale);
  const tag = localeTag(locale);
  const { projectId } = await params;
  const { error, notice } = await searchParams;
  const { supabase, userId } = await requireUser();
  const [{ data: project }, { data: me }, { data: plan }] = await Promise.all([
    supabase.from("projects").select("name, description").eq("id", projectId).maybeSingle(),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("plans").select("version").eq("project_id", projectId).eq("status", "approved").maybeSingle(),
  ]);
  if (!project) notFound();
  const canEdit = me?.role === "owner" || me?.role === "engineer";
  if (canEdit) { await matchUnplacedFiles(supabase, projectId).catch(() => []); await refreshFileTasks(supabase, projectId); }
  // The receipt: every part file uploaded lately, what it was taken as, and the part it went to (or why none).
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data: recent } = await supabase.from("project_references").select("id, filename, kind, nda, identify_note, identified_at, part_id, created_at, project_parts(mpn)")
    .eq("project_id", projectId).in("kind", ["datasheet", "model_3d", "drawing", "other"]).gte("created_at", since).order("created_at", { ascending: false }).limit(40);
  const received = (recent ?? []).filter((r) => r.kind !== "other" || /\.(kicad_sym|kicad_mod)$/i.test(r.filename));
  const { data: rows } = await supabase.from("owner_file_tasks").select("id, kind, mpn, manufacturer, title, why, where_to_look, status, created_at, closed_at, closed_note, research, received_at, received_file, tasks(title)")
    .eq("project_id", projectId).order("created_at");
  const open = (rows ?? []).filter((r) => r.status === "open");
  // The same part asked for by several steps (or under another spelling of its number) is one card.
  const groups = groupRequests(open);
  // Files other projects put in the VX Design parts library, for the parts on this list.
  const { data: lib } = await supabase.rpc("parts_library", { p_query: null, p_exclude: projectId, p_limit: 2000 });
  const library = ((lib ?? []) as { id: string; mpn: string; manufacturer: string | null; kind: string; filename: string; added_at: string }[])
    .map((x) => ({ ...x, key: partKey(x.mpn) }));
  const libraryFor = (mpn: string | null, kinds: string[]) => {
    if (!mpn) return [];
    const k = partKey(mpn);
    return library.filter((x) => samePart(x.key, k) && kinds.some((kind) => answers(kind, x.kind))).slice(0, 6);
  };
  // A file counts as received for a request when it is attached to that part (any spelling of its number) and is the right kind.
  const { data: refs } = await supabase.from("project_references").select("filename, kind, created_at, project_parts(mpn)")
    .eq("project_id", projectId).not("part_id", "is", null).order("created_at", { ascending: false }).limit(1000);
  const attached = (refs ?? []).map((x) => ({ key: partKey((x.project_parts as unknown as { mpn: string } | null)?.mpn ?? ""), kind: x.kind as string, file: x.filename as string, at: x.created_at as string }));
  const receivedFor = (x: { kind: string; mpn: string | null; received_at: string | null; received_file: string | null }) => {
    if (x.received_at) return { file: x.received_file ?? "", at: x.received_at };
    if (!x.mpn) return null;
    const k = partKey(x.mpn);
    const hit = attached.find((a) => samePart(a.key, k) && answers(x.kind, a.kind));
    return hit ? { file: hit.file, at: hit.at } : null;
  };
  const closed = (rows ?? []).filter((r) => r.status !== "open");
  const today = new Date().toLocaleDateString(tag, { year: "numeric", month: "long", day: "numeric" });

  return (
    <main className="todo-page">
      <p className="crumbs no-print"><Link href="/projects">{T.projects}</Link> / <Link href={`/projects/${projectId}`}>{project.name}</Link> /</p>
      <div className="todo-head">
        <div>
          <h1>{T.todoTitle} <HelpTip topic="to-do" /></h1>
          <p className="todo-meta" data-testid="todo-meta"><strong>{project.name}</strong>{plan ? T.planV(plan.version) : null} · {today} · {T.openN(groups.length)}{closed.length ? T.doneN(closed.length) : ""}</p>
        </div>
        <PrintButton label={T.print} />
      </div>
      <Banner error={error} notice={notice} />
      <p className="lead no-print">{T.todoLead[0]}<Link href={`/projects/${projectId}/inputs`}>{T.inputs}</Link>{T.todoLead[1]}</p>
      {canEdit && (
        <div className="row tight wrap no-print">
          <TodoUpload projectId={projectId} label={T.uploadOn} title={T.uploadTitle} hint={T.uploadHint} close={T.closeDialog} />
          <form action={researchParts.bind(null, projectId)}><SubmitButton variant="secondary">{T.research}</SubmitButton></form>
          <form action={checkDuplicates.bind(null, projectId)}><SubmitButton variant="secondary">{T.checkDupes}</SubmitButton></form>
          <span className="small muted">{T.researchHint}</span>
        </div>
      )}

      {received.length > 0 && (
        <section className="card no-print todo-received" data-testid="todo-received">
          <h2>{T.received}</h2>
          <p className="small muted">{T.receivedLead}</p>
          <ul className="plain">{received.map((r) => {
            const role = partFileRole(r.filename);
            const mpn = (r.project_parts as unknown as { mpn: string } | null)?.mpn;
            return (
              <li key={r.id}><span className="mono">{r.filename}</span> <span className="pill small">{role.type}</span>{" "}
                <span className={mpn ? "small" : r.identified_at ? "small warn-text" : "small muted"}>
                  {mpn ? T.usedFor(mpn, role.how) : r.identified_at ? T.noMatch(r.identify_note ?? "") : T.waitingRead}</span>
                {" "}<span className={r.nda ? "pill small nda-pill" : "pill small lib-pill"}>{r.nda ? T.ndaKept : T.inLibrary}</span>
                {canEdit && <form action={setReferenceNda.bind(null, projectId, r.id, !r.nda)} style={{ display: "inline", marginLeft: 6 }}>
                  <SubmitButton variant="secondary">{r.nda ? T.shareIt : T.markNda}</SubmitButton></form>}</li>
            );
          })}</ul>
        </section>
      )}

      {open.length === 0 && <p className="card">{T.nothing}</p>}
      <ol className="todo-list" data-testid="todo-list">
        {groups.map((g, i) => {
          const r = g[0]!;
          const ids = g.map((x) => x.id).join(",");
          const mpn = g.find((x) => x.mpn)?.mpn ?? null;
          const maker = g.find((x) => x.manufacturer)?.manufacturer ?? null;
          const q = encodeURIComponent([mpn, maker, SEARCH[r.kind] ?? ""].filter(Boolean).join(" "));
          const steps = [...new Set(g.map((x) => (x.tasks as unknown as { title: string } | null)?.title).filter(Boolean))] as string[];
          const whys = [...new Set(g.map((x) => x.why).filter(Boolean))] as string[];
          const wheres = [...new Set(g.map((x) => x.where_to_look).filter(Boolean))] as string[];
          const kinds = [...new Set(g.map((x) => x.kind))];
          const got = g.map((x) => receivedFor(x));
          const all = got.every(Boolean);
          const rs = (g.find((x) => x.research)?.research ?? null) as Research | null;
          return (
            <li key={r.id} id={`item-${r.id}`} className={all ? "todo-item todo-received-item" : "todo-item"}>
              <div className={all ? "todo-check checked" : "todo-check"} aria-hidden="true">{all ? "✓" : null}</div>
              <div className="todo-body">
                <div className="todo-title"><span className="todo-n">{i + 1}.</span> <strong>{r.title}</strong> {kinds.map((k) => <span key={k} className="pill">{T.kind[k] ?? k}</span>)}</div>
                {g.length > 1 && (
                  <div className="todo-same" data-testid="todo-same"><span className="small muted">{T.sameAsk(g.length)}</span>
                    <ul className="plain small">{g.map((x, k) => <li key={x.id}>{got[k] ? "✓" : "○"} {x.title}</li>)}</ul></div>
                )}
                <dl className="todo-facts">
                  {mpn && <><dt>{T.part}</dt><dd><span className="mono">{mpn}</span>{maker ? ` · ${maker}` : ""}</dd></>}
                  {whys.length > 0 && <><dt>{T.why}</dt><dd>{whys.map((w, k) => <div key={k}>{w}</div>)}</dd></>}
                  {wheres.length > 0 && <><dt>{T.where}</dt><dd>{wheres.map((w, k) => <div key={k}>{linkify(w)}</div>)}</dd></>}
                  {steps.length > 0 && <><dt>{T.askedBy}</dt><dd>{steps.map((st) => <div key={st}>{T.theStep(st)}</div>)}</dd></>}
                  {rs && <><dt>{T.distributors}</dt><dd>
                      {!rs.found.length ? <span className="warn-text">{T.notFoundAll}</span> : <ul className="plain">
                        {rs.found.map((f) => <li key={f.provider}><strong>{f.provider}</strong>: <span className="mono">{f.mpn}</span>{f.manufacturer ? ` · ${f.manufacturer}` : ""}{f.lifecycle !== "active" && f.lifecycle !== "unknown" ? ` · ${f.lifecycle}` : ""}
                          {f.productUrl && <> · <a href={f.productUrl} target="_blank" rel="noreferrer">{T.productPage} ↗</a></>}
                          {f.datasheetUrl && <> · <a href={f.datasheetUrl} target="_blank" rel="noreferrer">{T.datasheetLink} ↗</a></>}
                          {f.has3d && <> · {f.cadUrl ? <a href={f.cadUrl} target="_blank" rel="noreferrer">{T.model3d} ↗</a> : `${T.model3d} ✓`}</>}
                          {f.price && f.price.at1 != null && <div className="small" data-testid="todo-price">{T.price(
                            (f.price.stock ?? 0).toLocaleString(tag), money(f.price.at1, f.price.currency), f.price.at100 != null ? money(f.price.at100, f.price.currency) : "", f.price.sku ?? "")}</div>}</li>)}
                        {rs.notFoundAt.length > 0 && <li className="muted small">{T.notAt(rs.notFoundAt.join(", "))}</li>}
                      </ul>}
                      {rs.datasheet === "saved" && <div className="small">{T.sheetSaved(rs.savedFile ?? "")}</div>}
                      {rs.kicadModel && <div className="small" data-testid="todo-kicad-model">{T.kicadModel(rs.kicadModel.footprint)}</div>}
                      {r.kind === "3d_model" && !rs.kicadModel && rs.found.length > 0 && !rs.found.some((f) => f.cadUrl) && <div className="small muted">{T.cadHint}</div>}
                    </dd></>}
                  <dt>{T.added}</dt><dd>{new Date(r.created_at).toLocaleDateString(tag)}</dd>
                </dl>
                {!all && (() => {
                  const offers = libraryFor(mpn, kinds);
                  if (!offers.length) return null;
                  return (
                    <div className="todo-lib no-print" data-testid="todo-library"><strong>{T.libraryHas}</strong>
                      <ul className="plain small">{offers.map((o) => (
                        <li key={o.id}><span className="mono">{o.filename}</span> <span className="pill small">{T.kind[o.kind === "model_3d" ? "3d_model" : o.kind] ?? o.kind}</span>
                          {" "}<a href={`/library/file/${o.id}`}>{T.download}</a>
                          {canEdit && <form action={useLibraryFile.bind(null, projectId, o.id, o.mpn)} style={{ display: "inline", marginLeft: 6 }}>
                            <SubmitButton variant="go">{T.useIt}</SubmitButton></form>}</li>))}</ul></div>
                  );
                })()}
                {got.some(Boolean) && <p className="todo-got" data-testid="todo-got">✓ {T.gotIt([...new Set(got.filter(Boolean).map((x) => x!.file))].join(", "),
                  new Date(got.filter(Boolean).map((x) => x!.at).sort().pop()!).toLocaleDateString(tag))}</p>}
                <div className="todo-assign">{T.assignedTo}<span className="todo-line" />{T.doneOn}<span className="todo-line short" /></div>
                <div className="row tight wrap no-print">
                  {mpn && <a className="btn btn-small" href={`https://www.google.com/search?q=${q}`} target="_blank" rel="noreferrer">{T.searchWeb}</a>}
                  {canEdit ? <OpenTodoUpload label={T.uploadOn} /> : <Link className="btn btn-small" href={`/projects/${projectId}/inputs`}>{T.uploadOn}</Link>}
                  {canEdit && <form action={setFileTasks.bind(null, projectId, ids, "done")}><SubmitButton variant={all ? "go" : "secondary"}>{T.done}</SubmitButton></form>}
                  {canEdit && <form action={setFileTasks.bind(null, projectId, ids, "not_needed")}><SubmitButton variant="secondary">{T.notNeeded}</SubmitButton></form>}
                  <details className="todo-ask">
                    <summary className="btn btn-small btn-secondary">{T.askQuestion}</summary>
                    <form action={askAboutItem.bind(null, projectId, r.id)} className="todo-ask-form">
                      <textarea id={`ask-${r.id}`} name="message" rows={3} required placeholder={T.todoAskPlaceholder} aria-label={T.askQuestion} />
                      <div className="row tight wrap"><SubmitButton>{T.askSend}</SubmitButton><DictateButton target={`ask-${r.id}`} label={T.dictate} /></div>
                      <span className="small muted">{T.askHint}</span>
                    </form>
                  </details>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {closed.length > 0 && (
        <details className="no-print todo-closed">
          <summary>{T.closed(closed.length)}</summary>
          <ul className="list">{closed.map((r) => (
            <li key={r.id}>{r.status === "done" ? "✓" : "–"} {r.title} <span className="muted small">· {r.status === "done" ? T.doneWord : T.notNeededWord}{r.closed_at ? ` ${new Date(r.closed_at).toLocaleDateString(tag)}` : ""}</span>
              {r.closed_note && <div className="small muted">{r.closed_note}</div>}
              {canEdit && <form action={setFileTask.bind(null, projectId, r.id, "open")} style={{ display: "inline", marginLeft: 8 }}><SubmitButton variant="secondary">{T.openAgain}</SubmitButton></form>}</li>))}</ul>
        </details>
      )}
    </main>
  );
}
