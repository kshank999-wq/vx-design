import Link from "next/link";
import { HelpTip } from "@/components/Help";
import { notFound, redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { StageBar } from "@/components/StageBar";
import { Banner } from "@/components/Banner";
import { activePlanRequest, PlanRequestStatus } from "@/components/PlanRequestStatus";
import { ScanBadge } from "@/components/ScanBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { StagedFileInput } from "@/components/StagedFileInput";
import { requireUser } from "@/lib/auth";
import { PlanChangesNotice } from "@/components/PlanChangesNotice";
import { costHistory, estimate } from "@/lib/cost-estimate";
import { CostHint } from "@/components/CostHint";
import { planChanges } from "@/lib/plan-inputs";
import { bulkReviewRequirements, createPlan, inviteMember, runExtraction, setRequirementStatus, uploadDocument } from "./actions";
import { confirmStandard, proposeStandard } from "@/app/knowledge/actions";
import { LicenseFlag, SourceForm } from "@/components/Knowledge";
import { APPLICABILITY, type License } from "@/lib/knowledge";
import { setupState } from "@/lib/setup";
import { words } from "@/lib/words";
import { Walkthrough } from "@/components/Walkthrough";
import { walkthrough } from "@/lib/walkthrough";
import { getLocale } from "@/lib/i18n";
import { overviewWords } from "@/lib/overview-words";
import { navWords } from "@/lib/nav-words";

export const maxDuration = 300;

interface ExtractionReport {
  model?: string;
  offline?: boolean;
  requirements?: number;
  dropped?: { statement: string; reason: string }[];
  open_questions?: { question: string; blockId: string | null }[];
  error?: string;
}

const TABS = ["overview", "documents", "requirements", "plans", "standards", "team"];
const PAGE = 50;
const DOCS_SHOWN = 8;


const canEditRole = (r: string | undefined) => r === "owner" || r === "engineer";

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string; notice?: string; tab?: string; page?: string; status?: string; q?: string; doc?: string }>;
}) {
  const locale = await getLocale();
  const { planState, runState } = words(locale);
  const O = overviewWords(locale);
  const N = navWords(locale).items;
  const { projectId } = await params;
  const sp = await searchParams;
  const { error, notice } = sp;
  const tab = TABS.includes(sp.tab ?? "") ? sp.tab! : "overview";
  const { supabase, userId } = await requireUser();

  const [{ data: project }, { data: docs }, { data: reqs }, { data: plans }, { data: me }, { data: runs }] = await Promise.all([
    supabase.from("projects").select("id, name, description").eq("id", projectId).maybeSingle(),
    supabase.from("documents").select("id, title, filename, storage_path, mime_type, extraction_status, extraction_report, created_at")
      .eq("project_id", projectId).order("created_at"),
    supabase.from("requirements").select("id, ref_code, kind, priority, status, text, source_section, source_page, source_excerpt, block_id, notes, document_id")
      .eq("project_id", projectId).order("ref_code"),
    supabase.from("plans").select("id, version, label, status, summary, created_at, generator").eq("project_id", projectId).order("version", { ascending: false }),
    supabase.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle(),
    supabase.from("runs").select("id, name, status, mode, created_at, report, plans(version)").eq("project_id", projectId)
      .order("created_at", { ascending: false }).limit(10),
  ]);
  if (!project) notFound();
  // Clients work in the workspace: chat, results and approval stops, without the engineering internals.
  if (me?.role === "client") redirect(`/projects/${projectId}/workspace`);
  const isOwner = me?.role === "owner";
  const [{ data: members }, { data: invitations }, { data: projectStandards }, { data: allStandards }, { data: projectSources }] = await Promise.all([
    supabase.from("project_members").select("user_id, role").eq("project_id", projectId),
    isOwner ? supabase.from("project_invitations").select("id, email, role, created_at, accepted_at").eq("project_id", projectId).order("created_at")
            : Promise.resolve({ data: [] as never[] }),
    supabase.from("project_standards").select("id, applicability, rationale, status, confirmed_at, standards(identifier, title, edition, license, review_status)")
      .eq("project_id", projectId).order("created_at"),
    supabase.from("standards").select("id, identifier, title, domain").order("domain").order("identifier"),
    supabase.from("sources").select("id, title, identifier, publisher, license, status, indexed_chunks").eq("project_id", projectId).order("created_at"),
  ]);
  const changes = me?.role && me.role !== "client" ? await planChanges(supabase, projectId) : null;
  const building = await activePlanRequest(supabase, projectId);
  const setup = canEditRole(me?.role) ? await setupState(supabase, projectId) : null;
  const approvedPlan = (plans ?? []).find((p) => p.status === "approved");
  const roleCounts = Object.entries((members ?? []).reduce<Record<string, number>>((m, x) => ({ ...m, [x.role]: (m[x.role] ?? 0) + 1 }), {}));
  const { data: scans } = await supabase.from("file_scans").select("path, status, signature").eq("bucket", "project-files")
    .in("path", (docs ?? []).map((d) => d.storage_path));
  const scanOf = new Map((scans ?? []).map((x) => [x.path, x]));
  const canEdit = me?.role === "owner" || me?.role === "engineer";
  const docTitle = new Map((docs ?? []).map((d) => [d.id, d.title]));
  const counts = { total: reqs?.length ?? 0, rejected: reqs?.filter((r) => r.status === "rejected").length ?? 0,
    ambiguous: reqs?.filter((r) => r.status === "ambiguous").length ?? 0, confirmed: reqs?.filter((r) => r.status === "confirmed").length ?? 0,
    extracted: reqs?.filter((r) => r.status === "extracted").length ?? 0 };
  const history = changes?.items.length ? await costHistory(supabase, projectId) : null;
  const genCost = !history && canEdit ? estimate(await costHistory(supabase, projectId), "planFull", { scale: Math.max(0.15, (counts.total - counts.rejected) / 714) }) : null;
  const planCost = history ? { update: estimate(history, "planUpdate"), fresh: estimate(history, "planFull", { scale: Math.max(0.15, (counts.total - counts.rejected) / 714) }) } : undefined;

  const filtered = (reqs ?? []).filter((r) => (!sp.status || r.status === sp.status) && (!sp.doc || r.document_id === sp.doc)
    && (!sp.q || `${r.ref_code} ${r.text}`.toLowerCase().includes(sp.q.toLowerCase())));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pageNo = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const shown = filtered.slice((pageNo - 1) * PAGE, pageNo * PAGE);
  const pageHref = (n: number) => `/projects/${projectId}?${new URLSearchParams({ tab: "requirements", page: String(n), ...(sp.q ? { q: sp.q } : {}), ...(sp.status ? { status: sp.status } : {}), ...(sp.doc ? { doc: sp.doc } : {}) })}`;
  const latestPlan = (plans ?? [])[0];
  const tabCount: Record<string, string> = { documents: String((docs ?? []).length), requirements: String(counts.total - counts.rejected), plans: String((plans ?? []).length),
    standards: String((projectStandards ?? []).length), team: String((members ?? []).length) };

  const W = walkthrough(locale).text;
  return (
    <main>
      <p className="crumbs"><Link href="/projects">{O.crumbProjects}</Link> /</p>
      <div className="title-row">
        <div><h1>{project.name}</h1>{project.description && <p className="muted" style={{ margin: 0 }}>{project.description}</p>}
          <p className="page-intro" data-testid="page-intro">{W.overviewIntro}</p></div>
        <div className="row">{(docs ?? []).some((d) => d.extraction_status === "running") && <AutoRefresh intervalMs={4000} />}
          {me?.role && me.role !== "client" && <Link href={`/projects/${projectId}/setup`} className="btn">{W.guidedSetup}</Link>}
          <Link href={`/projects/${projectId}/workspace`} className={setup && !latestPlan ? "btn" : "btn btn-primary"}>{W.openWorkspace}</Link></div>
      </div>
      <StageBar supabase={supabase} projectId={projectId} />
      <Banner error={error} notice={notice} />
      {me?.role && me.role !== "client" && <PlanRequestStatus supabase={supabase} projectId={projectId} from={`/projects/${projectId}`} />}
      {setup && tab === "overview" && <Walkthrough projectId={projectId} stepDone={setup.stepDone} building={!!building} runs={(runs ?? []).length}
        plan={latestPlan ? { id: latestPlan.id, status: latestPlan.status, approved: approvedPlan?.id ?? null } : null} />}
      <PlanChangesNotice cost={planCost} changes={changes} canEdit={canEdit} building={!!building} action={createPlan.bind(null, projectId, "project", "revise")} fresh={createPlan.bind(null, projectId, "project", "fresh")} />
      <nav className="tabs" aria-label={O.tabsLabel} data-testid="project-tabs">{TABS.map((k) => (
        <Link key={k} href={k === "overview" ? `/projects/${projectId}` : `/projects/${projectId}?tab=${k}`} aria-current={tab === k ? "page" : undefined} className="tab">
          {O.tabs[k]}{tabCount[k] ? <span className="tab-count">{tabCount[k]}</span> : null}</Link>))}</nav>
      {tab === "overview" && <>
      <div className="tiles overview-tiles" data-testid="overview-tiles">
        <Link className="tile" href={`/projects/${projectId}?tab=documents`}><strong>{(docs ?? []).length}</strong> {O.specs((docs ?? []).length)}<span className="muted small">{O.read((docs ?? []).filter((d) => d.extraction_status === "done").length)}</span></Link>
        <Link className="tile" href={`/projects/${projectId}?tab=requirements`}><strong>{counts.total - counts.rejected}</strong> {O.reqs(counts.total - counts.rejected)}<span className="muted small">{O.reqSub(counts.confirmed, counts.ambiguous)}</span></Link>
        {(() => {
          // The plan the work runs on, not merely the newest version (a newer draft may be out of date).
          const inUse = (plans ?? []).find((p) => p.status === "approved");
          const shown = inUse ?? latestPlan;
          const newer = inUse ? (plans ?? []).filter((p) => p.version > inUse.version && ["draft", "awaiting_approval"].includes(p.status)) : [];
          return <Link className="tile" href={shown ? `/projects/${projectId}/plans/${shown.id}` : `/projects/${projectId}?tab=plans`}><strong>{shown ? O.planVersion(shown.version) : O.noPlan}</strong> {shown ? (inUse ? O.ofPlanInUse : O.ofPlan) : O.yet}
            <span className="muted small">{shown ? planState(shown.status) : O.notMadeYet}{newer.length ? O.newer(newer.map((p) => p.version)) : ""}</span></Link>;
        })()}
        <Link className="tile" href={`/projects/${projectId}?tab=plans`}><strong>{(runs ?? []).length}</strong> {O.runs((runs ?? []).length)}<span className="muted small">{(runs ?? [])[0] ? O.latest(runState((runs ?? [])[0]!.status)) : O.noneYet}</span></Link>
      </div>
      <p className="card small" data-testid="inputs-link"><Link href={`/projects/${projectId}/inputs`} className="btn btn-primary">{O.inputs}</Link>{" "}
        {O.inputsText}</p>
      <div className="section-map" data-testid="section-map">
        <div className="group"><h2>{O.map.define}</h2><div className="links">
          <Link href={`/projects/${projectId}/risks`} className="btn">{N.risks}</Link><Link href={`/projects/${projectId}/wizard`} className="btn">{N.wizard}</Link><Link href={`/projects/${projectId}/concepts`} className="btn">{N.concepts}</Link><Link href={`/projects/${projectId}/trades`} className="btn">{N.trades}</Link><Link href={`/projects/${projectId}/stages`} className="btn">{N.stages}</Link></div></div>
        <div className="group"><h2>{O.map.design}</h2><div className="links">
          <Link href={`/projects/${projectId}/workspace`} className="btn">{O.map.workspace}</Link><Link href={`/projects/${projectId}/mechanical`} className="btn">{N.mechanical}</Link>{me?.role && me.role !== "client" && <><Link href={`/projects/${projectId}/flux`} className="btn">{N.flux}</Link><Link href={`/projects/${projectId}/optimize`} className="btn">{N.optimize}</Link></>}</div></div>
        <div className="group"><h2>{O.map.make}</h2><div className="links">
          {me?.role && me.role !== "client" && <><Link href={`/projects/${projectId}/manufacturing`} className="btn">{N.manufacturing}</Link><Link href={`/projects/${projectId}/assembly`} className="btn">{N.assembly}</Link><Link href={`/projects/${projectId}/dfm`} className="btn">{N.dfm}</Link><Link href={`/projects/${projectId}/rfqs`} className="btn">{N.rfqs}</Link></>}
          <Link href={`/projects/${projectId}/releases`} className="btn">{N.releases}</Link><Link href={`/projects/${projectId}/production`} className="btn">{N.production}</Link><Link href={`/projects/${projectId}/inspection`} className="btn">{N.inspection}</Link></div></div>
        <div className="group"><h2>{O.map.prove}</h2><div className="links">
          <Link href={`/projects/${projectId}/validation`} className="btn">{N.validation}</Link><Link href={`/projects/${projectId}/compliance`} className="btn">{N.compliance}</Link><Link href={`/projects/${projectId}/lifecycle`} className="btn">{N.lifecycle}</Link></div></div>
      </div>


      <section className="card small">
        <h3>{O.models}</h3>
        <p className="small">{O.modelsText} <Link href={`/projects/${projectId}/models`}>{O.openModels}</Link></p>
      </section>

      </>}
      {tab === "documents" && <>
      <section>
        <h2>{O.specDocs}</h2>
        <table>
          <thead><tr><th>{O.docCol}</th><th>{O.extractionCol}</th><th /></tr></thead>
          <tbody>
            {(docs ?? []).slice(0, sp.doc === "all" ? undefined : DOCS_SHOWN).map((d) => {
              const report = (d.extraction_report ?? {}) as ExtractionReport;
              return (
                <tr key={d.id}>
                  <td><strong>{d.title}</strong><div className="muted small">{d.filename} <ScanBadge status={scanOf.get(d.storage_path)?.status} signature={scanOf.get(d.storage_path)?.signature} /></div></td>
                  <td>
                    <span className={`pill pill-${d.extraction_status}`}>{O.extraction[d.extraction_status] ?? d.extraction_status}</span>
                    {d.extraction_status === "done" && (
                      <div className="small muted">
                        {O.docSummary(report.requirements, report.model)}
                        {report.dropped?.length ? O.dropped(report.dropped.length) : ""}
                      </div>
                    )}
                    {report.error && <div className="small error-text">{report.error}</div>}
                  </td>
                  <td className="right">
                    {canEdit && (
                      <form action={runExtraction.bind(null, projectId, d.id, "project")}>
                        <SubmitButton variant="secondary" pendingText={O.extracting}>
                          {d.extraction_status === "pending" ? O.extract : O.reExtract}
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!docs?.length && <tr><td colSpan={3} className="muted">{O.uploadFirst}</td></tr>}
          </tbody>
        </table>
        {(docs ?? []).length > DOCS_SHOWN && sp.doc !== "all" && <p><Link className="btn" href={`/projects/${projectId}?tab=documents&doc=all`}>{O.showAllDocs((docs ?? []).length)}</Link></p>}
        {canEdit && (
          <form action={uploadDocument.bind(null, projectId)} className="row upload">
            <StagedFileInput name="file" bucket="project-files" prefix={`${projectId}/uploads`} accept=".docx,.pdf,.md,.txt" required ariaLabel={O.specFile} />
            <SubmitButton pendingText={O.uploading}>{O.upload}</SubmitButton>
          </form>
        )}
        {(docs ?? []).flatMap((d) => ((d.extraction_report ?? {}) as ExtractionReport).open_questions ?? []).length > 0 && (
          <details className="card">
            <summary>{O.openQuestions}</summary>
            <ul>{(docs ?? []).flatMap((d) => (((d.extraction_report ?? {}) as ExtractionReport).open_questions ?? [])
              .map((q, i) => <li key={`${d.id}-${i}`}>{q.question}{q.blockId && <span className="muted small"> [{q.blockId}]</span>}</li>))}</ul>
          </details>
        )}
      </section>

      </>}
      {tab === "requirements" && <>
      <section>
        <h2>{O.requirements} <HelpTip topic="requirements" /></h2>
        <p className="muted small">
          {O.reqCounts(counts.total, counts.confirmed, counts.ambiguous, counts.rejected)} {O.reqLinks}
        </p>
        {canEdit && (counts.extracted > 0 || counts.ambiguous > 0) && (
          <div className="card stack" data-testid="bulk-review">
            <p className="small"><strong>{O.bulkTitle}</strong> {O.bulkText}{sp.doc ? O.thisDocOnly : ""}.</p>
            <div className="row">
              {counts.extracted > 0 && <form action={bulkReviewRequirements.bind(null, projectId, "extracted", "confirmed")}>{sp.doc && <input type="hidden" name="doc" value={sp.doc} />}
                <button type="submit">{O.confirmExtracted(sp.doc ? null : counts.extracted)}</button></form>}
              {counts.ambiguous > 0 && <form action={bulkReviewRequirements.bind(null, projectId, "ambiguous", "confirmed")}>{sp.doc && <input type="hidden" name="doc" value={sp.doc} />}
                <button type="submit" className="secondary">{O.confirmAmbiguous(sp.doc ? null : counts.ambiguous)}</button></form>}
            </div>
          </div>
        )}
        <form method="get" className="row filters" data-testid="req-filters">
          <input type="hidden" name="tab" value="requirements" />
          <input name="q" defaultValue={sp.q ?? ""} placeholder={O.searchPlaceholder} aria-label={O.searchLabel} style={{ flex: 1, minWidth: 200 }} />
          <select name="status" defaultValue={sp.status ?? ""} aria-label={O.statusFilter}><option value="">{O.allStatuses}</option>
            {["extracted", "confirmed", "ambiguous", "rejected"].map((x) => <option key={x} value={x}>{O.reqStatus[x]}</option>)}</select>
          <select name="doc" defaultValue={sp.doc ?? ""} aria-label={O.docFilter}><option value="">{O.allDocs}</option>
            {(docs ?? []).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select>
          <button className="btn" type="submit">{O.filter}</button>
          {(sp.q || sp.status || sp.doc) && <Link className="btn btn-link" href={`/projects/${projectId}?tab=requirements`}>{O.clear}</Link>}
        </form>
        <p className="small muted" data-testid="req-page">{shown.length ? O.showing((pageNo - 1) * PAGE + 1, (pageNo - 1) * PAGE + shown.length, filtered.length) : O.noneMatch(counts.total)}</p>
        <table className="reqs">
          <thead><tr><th>{O.refCol}</th><th>{O.reqCol}</th><th>{O.sourceCol}</th><th>{O.statusCol}</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={r.status === "rejected" ? "rejected" : ""}>
                <td className="mono">{r.ref_code}<div className="muted small">{r.kind} · {r.priority}</div></td>
                <td>{r.text}{r.notes && <div className="small warn-text">{O.open} {r.notes}</div>}</td>
                <td className="small">
                  <details>
                    <summary>{docTitle.get(r.document_id)} § {r.source_section}{r.source_page ? O.page(r.source_page) : ""}</summary>
                    <blockquote>{r.source_excerpt}</blockquote>
                    <span className="muted mono">{r.block_id}</span>
                  </details>
                </td>
                <td>
                  <span className={`pill pill-${r.status}`}>{O.reqStatus[r.status] ?? r.status}</span>
                  {canEdit && (
                    <div className="row tight">
                      {r.status !== "confirmed" && (
                        <form action={setRequirementStatus.bind(null, projectId, r.id, "confirmed")}>
                          <button className="btn btn-link" type="submit">{O.confirm}</button>
                        </form>
                      )}
                      {r.status !== "rejected" && (
                        <form action={setRequirementStatus.bind(null, projectId, r.id, "rejected")}>
                          <button className="btn btn-link" type="submit">{O.reject}</button>
                        </form>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!reqs?.length && <tr><td colSpan={4} className="muted">{O.noReqs}</td></tr>}
          </tbody>
        </table>
        {pages > 1 && <nav className="row pager" aria-label={O.reqPages}>
          {pageNo > 1 && <Link className="btn" href={pageHref(pageNo - 1)}>{O.previous}</Link>}
          <span className="small muted">{O.pageOf(pageNo, pages)}</span>
          {pageNo < pages && <Link className="btn" href={pageHref(pageNo + 1)}>{O.next}</Link>}</nav>}
      </section>

      </>}
      {tab === "plans" && <>
      <section>
        <h2>{O.plans}</h2>
        <ul className="list">
          {(plans ?? []).map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${projectId}/plans/${p.id}`}><strong>{O.planV(p.label ?? p.version)}</strong></Link>
              <span className={`pill pill-${p.status}`}>{planState(p.status)}</span>
              <span className="muted small"> {(p.generator as { model?: string })?.model}</span>
              {p.summary && <div className="muted small">{p.summary}</div>}
            </li>
          ))}
          {!plans?.length && <li className="muted">{O.noPlans}</li>}
        </ul>
        {canEdit && (
          <form action={createPlan.bind(null, projectId, "project")}>
            <SubmitButton disabled={counts.total - counts.rejected === 0} pendingText={O.generating}>
              {O.generate}
            </SubmitButton>
            <CostHint e={planCost?.fresh ?? (genCost ?? undefined)} />
          </form>
        )}
      </section>

      <section>
        <h2>{O.runsTitle}</h2>
        <ul className="list">
          {(runs ?? []).map((r) => (
            <li key={r.id}>
              <Link href={`/projects/${projectId}/runs/${r.id}`}><strong>{r.name || O.run}</strong></Link>
              <span className={`pill pill-${r.status}`}>{runState(r.status)}</span>
              <span className="muted small">{O.runMeta((r.plans as unknown as { version: number }).version, r.mode, new Date(r.created_at).toLocaleString(locale === "fr" ? "fr-CA" : "en-US"))}</span>
              {(r.report as { headline?: string } | null)?.headline && <div className="small">{(r.report as { headline: string }).headline}</div>}
            </li>
          ))}
          {!runs?.length && <li className="muted">{O.noRuns}</li>}
        </ul>
      </section>

      </>}
      {tab === "standards" && <>
      <section>
        <h2>{O.standards}</h2>
        <p className="small muted">{O.standardsText} <Link href={`/knowledge?project=${projectId}`}>{O.searchKb}</Link></p>
        <table className="small" data-testid="project-standards">
          <thead><tr><th>{O.standardCol}</th><th>{O.applicabilityCol}</th><th>{O.whyCol}</th><th>{O.statusCol}</th></tr></thead>
          <tbody>
            {(projectStandards ?? []).map((ps) => {
              const st = ps.standards as unknown as { identifier: string; title: string; edition: string | null; license: License; review_status: string };
              return (
                <tr key={ps.id}>
                  <td><span className="mono">{st.identifier}</span> {st.title}
                    <div className="muted">{O.edition(st.edition)} <LicenseFlag license={st.license} /></div></td>
                  <td>{APPLICABILITY[ps.applicability]}</td>
                  <td>{ps.rationale}</td>
                  <td><span className={`pill pill-${ps.status === "confirmed" ? "complete" : "awaiting_approval"}`}>{O.standardStatus[ps.status] ?? ps.status}</span>
                    {ps.status === "proposed" && (me?.role === "owner" || me?.role === "reviewer") && (
                      <form action={confirmStandard.bind(null, projectId, ps.id)}><button className="btn btn-link" type="submit">{O.confirm}</button></form>
                    )}</td>
                </tr>
              );
            })}
            {!projectStandards?.length && <tr><td colSpan={4} className="muted">{O.noStandards}</td></tr>}
          </tbody>
        </table>
        {canEdit && (
          <form action={proposeStandard.bind(null, projectId)} className="row upload">
            <select name="standard_id" required aria-label={O.standardCol} defaultValue="">
              <option value="" disabled>{O.standardPick}</option>
              {(allStandards ?? []).map((s) => <option key={s.id} value={s.id}>{s.identifier} — {s.title.slice(0, 60)}</option>)}
            </select>
            <select name="applicability" aria-label={O.applicabilityCol} defaultValue="applies">
              {Object.entries(APPLICABILITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input name="rationale" required placeholder={O.whyPlaceholder} aria-label={O.whyLabel} style={{ flex: 1, minWidth: 200 }} />
            <SubmitButton pendingText={O.saving}>{O.propose}</SubmitButton>
          </form>
        )}
        <h3>{O.sources}</h3>
        <ul className="list small" data-testid="project-sources">
          {(projectSources ?? []).map((s) => (
            <li key={s.id}><Link href={`/knowledge/sources/${s.id}`}><strong>{s.identifier ? `${s.identifier} — ` : ""}{s.title}</strong></Link>
              <span className="muted"> {s.publisher} · {O.excerpts(s.indexed_chunks)}</span> <LicenseFlag license={s.license as License} />
              <span className={`pill pill-${s.status === "verified" ? "complete" : "awaiting_approval"}`}>{s.status}</span></li>
          ))}
          {!projectSources?.length && <li className="muted">{O.noSources}</li>}
        </ul>
        {canEdit && <details><summary>{O.addSource}</summary><SourceForm projectId={projectId} heading={O.addSourceHeading} /></details>}
      </section>

      </>}
      {tab === "team" && <>
      <section id="members">
        <h2>{O.people}</h2>
        <p className="small muted">{roleCounts.map(([r, n]) => O.roleCount(n, O.role[r] ?? r)).join(" · ")}. {O.clientsSee}</p>
        {isOwner && (
          <>
            {!!invitations?.length && (
              <table className="small" data-testid="invitations">
                <thead><tr><th>{O.invitedCol}</th><th>{O.roleCol}</th><th>{O.statusCol}</th></tr></thead>
                <tbody>{invitations.map((i) => (
                  <tr key={i.id}><td>{i.email}</td><td>{O.role[i.role] ?? i.role}</td><td>{i.accepted_at ? O.joined(new Date(i.accepted_at).toLocaleDateString(locale === "fr" ? "fr-CA" : "en-US")) : O.waiting}</td></tr>
                ))}</tbody>
              </table>
            )}
            <form action={inviteMember.bind(null, projectId)} className="row upload">
              <input type="email" name="email" required placeholder="name@company.com" aria-label={O.emailLabel} />
              <select name="role" aria-label={O.roleCol} defaultValue="client">
                <option value="client">{O.roleOption.client}</option>
                <option value="reviewer">{O.roleOption.reviewer}</option>
                <option value="engineer">{O.roleOption.engineer}</option>
                <option value="viewer">{O.roleOption.viewer}</option>
              </select>
              <SubmitButton pendingText={O.inviting}>{O.invite}</SubmitButton>
            </form>
          </>
        )}
      </section>
      </>}
    </main>
  );
}
