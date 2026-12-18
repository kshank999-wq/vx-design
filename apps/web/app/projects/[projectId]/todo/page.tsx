import { HelpTip } from "@/components/Help";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banner } from "@/components/Banner";
import { PrintButton } from "@/components/PrintButton";
import { SubmitButton } from "@/components/SubmitButton";
import { refreshFileTasks } from "@/components/FileTasks";
import { requireUser } from "@/lib/auth";
import { askAboutItem, researchParts, setFileTask } from "./actions";
import type { Research } from "@/lib/file-research";

/** Looking parts up at the distributors and fetching datasheets can take a minute. */
export const maxDuration = 300;
import { getLocale } from "@/lib/i18n";
import { questionsWords } from "@/lib/questions-words";
import { localeTag } from "@/lib/plan-card-words";
import { OpenTodoUpload, TodoUpload } from "@/components/TodoUpload";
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
  const { data: recent } = await supabase.from("project_references").select("id, filename, kind, identify_note, identified_at, part_id, created_at, project_parts(mpn)")
    .eq("project_id", projectId).in("kind", ["datasheet", "model_3d", "drawing", "other"]).gte("created_at", since).order("created_at", { ascending: false }).limit(40);
  const received = (recent ?? []).filter((r) => r.kind !== "other" || /\.(kicad_sym|kicad_mod)$/i.test(r.filename));
  const { data: rows } = await supabase.from("owner_file_tasks").select("id, kind, mpn, manufacturer, title, why, where_to_look, status, created_at, closed_at, research, received_at, received_file, tasks(title)")
    .eq("project_id", projectId).order("created_at");
  const open = (rows ?? []).filter((r) => r.status === "open");
  const closed = (rows ?? []).filter((r) => r.status !== "open");
  const today = new Date().toLocaleDateString(tag, { year: "numeric", month: "long", day: "numeric" });

  return (
    <main className="todo-page">
      <p className="crumbs no-print"><Link href="/projects">{T.projects}</Link> / <Link href={`/projects/${projectId}`}>{project.name}</Link> /</p>
      <div className="todo-head">
        <div>
          <h1>{T.todoTitle} <HelpTip topic="to-do" /></h1>
          <p className="todo-meta" data-testid="todo-meta"><strong>{project.name}</strong>{plan ? T.planV(plan.version) : null} · {today} · {T.openN(open.length)}{closed.length ? T.doneN(closed.length) : ""}</p>
        </div>
        <PrintButton label={T.print} />
      </div>
      <Banner error={error} notice={notice} />
      <p className="lead no-print">{T.todoLead[0]}<Link href={`/projects/${projectId}/inputs`}>{T.inputs}</Link>{T.todoLead[1]}</p>
      {canEdit && (
        <div className="row tight wrap no-print">
          <TodoUpload projectId={projectId} label={T.uploadOn} title={T.uploadTitle} hint={T.uploadHint} close={T.closeDialog} />
          <form action={researchParts.bind(null, projectId)}><SubmitButton variant="secondary">{T.research}</SubmitButton></form>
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
                  {mpn ? T.usedFor(mpn, role.how) : r.identified_at ? T.noMatch(r.identify_note ?? "") : T.waitingRead}</span></li>
            );
          })}</ul>
        </section>
      )}

      {open.length === 0 && <p className="card">{T.nothing}</p>}
      <ol className="todo-list" data-testid="todo-list">
        {open.map((r, i) => {
          const q = encodeURIComponent([r.mpn, r.manufacturer, SEARCH[r.kind] ?? ""].filter(Boolean).join(" "));
          const step = (r.tasks as unknown as { title: string } | null)?.title;
          return (
            <li key={r.id} id={`item-${r.id}`} className={r.received_at ? "todo-item todo-received-item" : "todo-item"}>
              <div className={r.received_at ? "todo-check checked" : "todo-check"} aria-hidden="true">{r.received_at ? "✓" : null}</div>
              <div className="todo-body">
                <div className="todo-title"><span className="todo-n">{i + 1}.</span> <strong>{r.title}</strong> <span className="pill">{T.kind[r.kind] ?? r.kind}</span></div>
                <dl className="todo-facts">
                  {r.mpn && <><dt>{T.part}</dt><dd><span className="mono">{r.mpn}</span>{r.manufacturer ? ` · ${r.manufacturer}` : ""}</dd></>}
                  {r.why && <><dt>{T.why}</dt><dd>{r.why}</dd></>}
                  {r.where_to_look && <><dt>{T.where}</dt><dd>{linkify(r.where_to_look)}</dd></>}
                  {step && <><dt>{T.askedBy}</dt><dd>{T.theStep(step)}</dd></>}
                  {(() => {
                    const rs = r.research as Research | null;
                    if (!rs) return null;
                    return <><dt>{T.distributors}</dt><dd>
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
                    </dd></>;
                  })()}
                  <dt>{T.added}</dt><dd>{new Date(r.created_at).toLocaleDateString(tag)}</dd>
                </dl>
                {r.received_at && <p className="todo-got" data-testid="todo-got">✓ {T.gotIt(r.received_file ?? "", new Date(r.received_at).toLocaleDateString(tag))}</p>}
                <div className="todo-assign">{T.assignedTo}<span className="todo-line" />{T.doneOn}<span className="todo-line short" /></div>
                <div className="row tight wrap no-print">
                  {r.mpn && <a className="btn btn-small" href={`https://www.google.com/search?q=${q}`} target="_blank" rel="noreferrer">{T.searchWeb}</a>}
                  {canEdit ? <OpenTodoUpload label={T.uploadOn} /> : <Link className="btn btn-small" href={`/projects/${projectId}/inputs`}>{T.uploadOn}</Link>}
                  {canEdit && <form action={setFileTask.bind(null, projectId, r.id, "done")}><SubmitButton variant={r.received_at ? "go" : "secondary"}>{T.done}</SubmitButton></form>}
                  {canEdit && <form action={setFileTask.bind(null, projectId, r.id, "not_needed")}><SubmitButton variant="secondary">{T.notNeeded}</SubmitButton></form>}
                  {r.status === "open" && (
                    <details className="todo-ask">
                      <summary className="btn btn-small btn-secondary">{T.askQuestion}</summary>
                      <form action={askAboutItem.bind(null, projectId, r.id)} className="todo-ask-form">
                        <textarea name="message" rows={3} required placeholder={T.todoAskPlaceholder} aria-label={T.askQuestion} />
                        <SubmitButton>{T.askSend}</SubmitButton>
                        <span className="small muted">{T.askHint}</span>
                      </form>
                    </details>
                  )}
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
              {canEdit && <form action={setFileTask.bind(null, projectId, r.id, "open")} style={{ display: "inline", marginLeft: 8 }}><SubmitButton variant="secondary">{T.openAgain}</SubmitButton></form>}</li>))}</ul>
        </details>
      )}
    </main>
  );
}
