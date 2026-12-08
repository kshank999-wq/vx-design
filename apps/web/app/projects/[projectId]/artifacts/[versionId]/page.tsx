import Link from "next/link";
import { notFound } from "next/navigation";
import { CsvTable, DesignView, DrcView, ErcView, EvidenceView, FabCheckView, FitReportView, LayoutView, ModelReportView, SourcedBomView } from "@/components/ArtifactViews";
import { BoardViewer } from "@/components/BoardViewer";
import { PowerView } from "@/components/PowerView";
import { requireUser } from "@/lib/auth";
import { words } from "@/lib/words";
import { getLocale } from "@/lib/i18n";
import { plainCheck } from "@/lib/plain-checks";
import { reportWords } from "@/lib/report-words";
import { localeTag } from "@/lib/plan-card-words";

const mono = (parts: string[]) => parts.map((x, i) => (i % 2 ? <span key={i} className="mono">{x}</span> : x));

const MAX_INLINE = 2 * 1024 * 1024;

export default async function ArtifactVersionPage({ params, searchParams }: {
  params: Promise<{ projectId: string; versionId: string }>;
  searchParams: Promise<{ embed?: string }>;
}) {
  const locale = await getLocale();
  const { fileName, check: checkName, result: resultName } = words(locale);
  const T = reportWords(locale);
  const tag = localeTag(locale);
  const { projectId, versionId } = await params;
  const embed = (await searchParams).embed === "1";
  const { supabase } = await requireUser();
  const { data: v } = await supabase.from("artifact_versions")
    .select("id, version, status, sha256, size_bytes, content_type, storage_path, tool_name, tool_version, tool_config, summary, created_at, committed_at, validated_at, produced_by_task_id, produced_by_execution_id, artifacts(name, kind), tasks:produced_by_task_id(key, title, plain_summary), projects!artifact_versions_project_id_fkey(name)")
    .eq("id", versionId).eq("project_id", projectId).maybeSingle();
  if (!v) notFound();

  const [{ data: signed }, { data: allChecks }, { data: siblings }] = await Promise.all([
    supabase.storage.from("project-files").createSignedUrl(v.storage_path, 3600),
    // Checks of the attempt that produced this file (ERC, netlist, footprints, datasheets), not only those attached to it.
    v.produced_by_task_id
      ? supabase.from("validations").select("id, kind, result, evidence_category, summary, execution_id, artifact_version_id, created_at")
          .eq("task_id", v.produced_by_task_id).order("created_at")
      : supabase.from("validations").select("id, kind, result, evidence_category, summary, execution_id, artifact_version_id, created_at")
          .eq("artifact_version_id", versionId),
    v.produced_by_task_id
      ? supabase.from("artifact_versions").select("id, version, status, validated_at, storage_path, content_type, artifacts(name)")
          .eq("produced_by_task_id", v.produced_by_task_id).neq("status", "superseded").order("created_at")
      : Promise.resolve({ data: [] as never[] }),
  ]);
  // The validation set that mentions this version, or else the most recent one for the task.
  const groups = new Map<string, NonNullable<typeof allChecks>>();
  for (const c of allChecks ?? []) groups.set(c.execution_id ?? "", [...(groups.get(c.execution_id ?? "") ?? []), c]);
  const checks = [...groups.values()].find((g) => g.some((c) => c.artifact_version_id === versionId)) ?? [...groups.values()].at(-1) ?? [];
  const artifact = v.artifacts as unknown as { name: string; kind: string };
  const task = v.tasks as unknown as { key: string; title: string } | null;
  const type = v.content_type ?? "";
  const label = v.status === "committed" ? T.accepted : v.status === "superseded" ? T.replaced : v.validated_at ? T.checkedWaiting : T.inProgress;

  let text: string | null = null;
  if ((type.startsWith("text/") || type.startsWith("application/json")) && (v.size_bytes ?? 0) <= MAX_INLINE) {
    const { data } = await supabase.storage.from("project-files").download(v.storage_path);
    text = data ? await data.text() : null;
  }
  const json = type.startsWith("application/json") && text ? (() => { try { return JSON.parse(text!); } catch { return null; } })() : null;
  const suffix = artifact.name.split("/").pop() ?? "";

  // Same-attempt outputs of the task (e.g. the schematic drawing next to its ERC report).
  const others = (siblings ?? []).filter((s) => s.id !== v.id && (s.status === "committed" || s.validated_at));
  const sibling = (end: string) => (siblings ?? []).find((s) => (s.artifacts as unknown as { name: string }).name.endsWith(`/${end}`));
  const signedOf = async (end: string) => {
    const s = sibling(end);
    return s ? (await supabase.storage.from("project-files").createSignedUrl(s.storage_path, 3600)).data?.signedUrl ?? null : null;
  };
  const isProject = suffix === "kicad-project";
  const hasBoard = !!sibling("board-glb");
  const isFab = suffix === "fab-package";
  let fabNotes: string | null = null;
  if (isFab && sibling("fab-notes")) {
    const { data } = await supabase.storage.from("project-files").download(sibling("fab-notes")!.storage_path);
    fabNotes = data ? await data.text() : null;
  }
  const gerbersUrl = isFab ? await signedOf("gerbers") : null;
  const panelUrl = isFab ? await signedOf("panel-render") : null;
  const isFit = suffix === "fit-report";
  const enclosureGlb = isFit ? await signedOf("enclosure-3d") : null;
  const [svgUrl, renderUrl, glbUrl] = await Promise.all([
    isProject && !hasBoard ? signedOf("schematic-svg") : null,
    (isProject || suffix === "board-glb") && hasBoard ? signedOf("render-3d") : null,
    isProject && hasBoard ? signedOf("board-glb") : null,
  ]);

  return (
    <main className={embed ? "embed" : undefined}>
      <p className="crumbs"><Link href="/projects">{T.projects}</Link> / <Link href={`/projects/${projectId}`}>{(v.projects as unknown as { name: string }).name}</Link> /</p>
      <div className="row spread">
        <h1>{fileName(artifact.name)} <span className="muted small" title={artifact.name}>{T.version(v.version)}</span></h1>
        <span className={`pill big pill-${v.status === "committed" ? "complete" : "awaiting_approval"}`}>{label}</span>
      </div>
      {(() => { const ps = (v.tasks as unknown as { plain_summary: string | null } | null)?.plain_summary;
        return ps ? <div className="plain-summary" data-testid="plain-summary"><p><strong>{T.plainWords}</strong>{ps}</p><a className="plain-more-link" href="#technical-detail">{T.seeTechnical}</a></div> : null; })()}
      {v.summary && <p>{v.summary}</p>}
      {signed?.signedUrl && <p><a className="btn btn-secondary" href={signed.signedUrl} download data-testid="download">{T.download}</a></p>}
      {(v.tool_config as { offline?: boolean })?.offline && (
        <p className="banner banner-warn">{T.offline}</p>
      )}
      {isProject && (
        <div className="card">
          <h3>{T.openKicad}</h3>
          {hasBoard ? (
            <p className="small">{mono(T.kicadBoard)}</p>
          ) : (
            <p className="small">{mono(T.kicadSchematic)}</p>
          )}
          {svgUrl && <img className="schematic" src={svgUrl} alt={T.schematicAlt} />}
          {glbUrl && <BoardViewer src={glbUrl} poster={renderUrl ?? undefined} />}
        </div>
      )}
      {isFab && (
        <div className="card" data-testid="order-card">
          <h3>{T.orderBoard}</h3>
          <ol className="small">
            <li>{T.order1}</li>
            <li>{T.order2a}<span className="mono">gerbers.zip</span>{gerbersUrl && <> (<a href={gerbersUrl} download>{T.downloadWord}</a>)</>}{T.order2b}</li>
            <li>{mono(T.order3)}</li>
            <li>{T.order4}</li>
          </ol>
          {fabNotes && <pre className="doc" data-testid="fab-notes">{fabNotes}</pre>}
          {panelUrl && <><h3>{T.panel}</h3><img className="render" src={panelUrl} alt={T.panelAlt} /></>}
        </div>
      )}
      {type === "image/png" && signed?.signedUrl && <img className="render" src={signed.signedUrl} alt={T.render(artifact.name)} />}
      {type === "model/gltf-binary" && signed?.signedUrl && (
        <div className="card"><p className="small muted">{T.orbit}{" "}{suffix === "enclosure-3d" ? T.enclosureExploded : T.kicadExport}</p>
          <BoardViewer src={signed.signedUrl} poster={renderUrl ?? undefined} /></div>
      )}
      {isFit && enclosureGlb && <div className="card"><p className="small muted">{T.explodedOrbit}</p><BoardViewer src={enclosureGlb} /></div>}
      {type === "model/stl" && <p className="small card">{T.stl}</p>}
      {type === "model/step" && ["base-step", "lid-step", "assembly-step"].includes(suffix) ? (
        <p className="small card">{T.stepPart(suffix.replace("-step", ""))}</p>
      ) : type === "model/step" && (
        <p className="small card">{T.stepBoard}</p>
      )}
      {type === "image/svg+xml" && signed?.signedUrl && (
        <a href={signed.signedUrl} target="_blank" rel="noreferrer"><img className="schematic" src={signed.signedUrl} alt={T.drawing(artifact.name)} /></a>
      )}
      {type === "application/pdf" && signed?.signedUrl && <iframe className="pdf" src={signed.signedUrl} title={artifact.name} />}
      {json && suffix === "erc-report" && <ErcView report={json} locale={locale} />}
      {json && suffix === "component-evidence" && <EvidenceView evidence={json} locale={locale} />}
      {json && suffix === "design" && <DesignView design={json} />}
      {json && suffix === "drc-report" && <DrcView report={json} locale={locale} />}
      {json && suffix === "model-report" && <ModelReportView models={json} locale={locale} />}
      {json && suffix === "layout" && <LayoutView layout={json} />}
      {json && suffix === "fab-check" && <FabCheckView check={json} locale={locale} />}
      {json && suffix === "sourced-bom" && <SourcedBomView bom={json} locale={locale} />}
      {json && suffix === "fit-report" && <FitReportView report={json} locale={locale} />}
      {json && suffix === "power-budget" && json.tree && json.report && <PowerView tree={json.tree} report={json.report} locale={locale} />}
      {json && !["erc-report", "component-evidence", "design", "drc-report", "model-report", "layout", "fab-check", "sourced-bom", "power-budget", "fit-report"].includes(suffix) &&
        <pre className="doc">{JSON.stringify(json, null, 2)}</pre>}
      {text !== null && type.startsWith("text/csv") && <CsvTable csv={text} />}
      {text !== null && !json && !type.startsWith("text/csv") && <pre className="doc">{text}</pre>}

      <details className="small card" id="technical"><summary>{T.fileDetails}</summary>
      <dl className="facts small">
        <dt>{T.name}</dt><dd className="mono">{artifact.name} ({artifact.kind})</dd>
        {task && <><dt>{T.madeBy}</dt><dd>{task.title} <span className="mono muted">{task.key}</span></dd></>}
        <dt>{T.tool}</dt><dd className="mono">{v.tool_name} {v.tool_version}</dd>
        <dt>SHA-256</dt><dd className="mono">{v.sha256}</dd>
        <dt>{T.created}</dt><dd>{new Date(v.created_at).toLocaleString(tag)}{v.committed_at && T.committed(new Date(v.committed_at).toLocaleString(tag))}</dd>
        <dt>{T.file}</dt><dd>{T.bytes(v.size_bytes, type)}</dd>
      </dl>
      </details>
      {checks.length > 0 && (
        <details className="small card" data-testid="checks-box"><summary>{T.checksOn}{(() => { const p = checks.filter((c) => c.result === "pass").length, w = checks.filter((c) => c.result === "warning").length, f = checks.length - p - w;
          return [p && T.passed(p), w && T.withNotes(w), f && T.attention(f)].filter(Boolean).join(", "); })()}</summary>
          <ul className="plain-checks">{checks.map((c) => { const p = plainCheck(c, locale); return <li key={c.id} className={`pc-${p.level}`}>{p.level === "pass" ? "✓" : p.level === "note" ? "•" : "✕"} {p.text}</li>; })}</ul>
          <ul className="small" data-testid="checks">{checks.map((c) => <li key={c.id}><span className={`pill pill-check-${c.result}`}>{resultName(c.result)}</span> {checkName(c.kind)}: {c.summary} <span className="muted">({c.evidence_category.replace(/_/g, " ")})</span></li>)}</ul>
        </details>
      )}

      {others.length > 0 && (
        <section>
          <h2>{T.otherFiles}</h2>
          <ul className="small">{others.map((s) => (
            <li key={s.id}><Link href={`/projects/${projectId}/artifacts/${s.id}${embed ? "?embed=1" : ""}`} >{fileName((s.artifacts as unknown as { name: string }).name)} <span className="mono muted small">{(s.artifacts as unknown as { name: string }).name} v{s.version}</span></Link></li>
          ))}</ul>
        </section>
      )}
    </main>
  );
}
