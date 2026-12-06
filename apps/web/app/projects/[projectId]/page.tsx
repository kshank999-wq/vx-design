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
import { runState } from "@/lib/words";
import { Walkthrough } from "@/components/Walkthrough";
import { walkthrough } from "@/lib/walkthrough";
import { getLocale } from "@/lib/i18n";

export const maxDuration = 300;

interface ExtractionReport {
  model?: string;
  offline?: boolean;
  requirements?: number;
  dropped?: { statement: string; reason: string }[];
  open_questions?: { question: string; blockId: string | null }[];
  error?: string;
}

const TABS: [string, string][] = [["overview", "Overview"], ["documents", "Documents"], ["requirements", "Requirements"], ["plans", "Plans and runs"],
  ["standards", "Standards"], ["team", "Team"]];
const PAGE = 50;
const DOCS_SHOWN = 8;

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", awaiting_approval: "Waiting for your OK", approved: "Approved", superseded: "Replaced by a newer version",
};

const canEditRole = (r: string | undefined) => r === "owner" || r === "engineer";

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string; notice?: string; tab?: string; page?: string; status?: string; q?: string; doc?: string }>;
}) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { error, notice } = sp;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "overview";
  const { supabase, userId } = await requireUser();

  const [{ data: project }, { data: docs }, { data: reqs }, { data: plans }, { data: me }, { data: runs }] = await Promise.all([
    supabase.from("projects").select("id, name, description").eq("id", projectId).maybeSingle(),
    supabase.from("documents").select("id, title, filename, storage_path, mime_type, extraction_status, extraction_report, created_at")
      .eq("project_id", projectId).order("created_at"),
    supabase.from("requirements").select("id, ref_code, kind, priority, status, text, source_section, source_page, source_excerpt, block_id, notes, document_id")
      .eq("project_id", projectId).order("ref_code"),
    supabase.from("plans").select("id, version, status, summary, created_at, generator").eq("project_id", projectId).order("version", { ascending: false }),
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

  const W = walkthrough(await getLocale()).text;
  return (
    <main>
      <p className="crumbs"><Link href="/projects">Projects</Link> /</p>
      <div className="title-row">
        <div><h1>{project.name}</h1>{project.description && <p className="muted" style={{ margin: 0 }}>{project.description}</p>}
          <p className="page-intro" data-testid="page-intro">{W.overviewIntro}</p></div>
        <div className="row">{(docs ?? []).some((d) => d.extraction_status === "running") && <AutoRefresh intervalMs={4000} />}
          {me?.role && me.role !== "client" && <Link href={`/projects/${projectId}/setup`} className="btn">{W.guidedSetup}</Link>}
          <Link href={`/projects/${projectId}/workspace`} className={setup && !latestPlan ? "btn" : "btn btn-primary"}>{W.openWorkspace}</Link></div>
      </div>
      <StageBar supabase={supabase} projectId={projectId} />
      <Banner error={error} notice={notice} />
      {me?.role && me.role !== "client" && <PlanRequestStatus supabase={supabase} projectId={projectId} />}
      {setup && tab === "overview" && <Walkthrough projectId={projectId} stepDone={setup.stepDone} building={!!building} runs={(runs ?? []).length}
        plan={latestPlan ? { id: latestPlan.id, status: latestPlan.status, approved: approvedPlan?.id ?? null } : null} />}
      <PlanChangesNotice cost={planCost} changes={changes} canEdit={canEdit} building={!!building} action={createPlan.bind(null, projectId, "project", "revise")} fresh={createPlan.bind(null, projectId, "project", "fresh")} />
      <nav className="tabs" aria-label="Project sections" data-testid="project-tabs">{TABS.map(([k, l]) => (
        <Link key={k} href={k === "overview" ? `/projects/${projectId}` : `/projects/${projectId}?tab=${k}`} aria-current={tab === k ? "page" : undefined} className="tab">
          {l}{tabCount[k] ? <span className="tab-count">{tabCount[k]}</span> : null}</Link>))}</nav>
      {tab === "overview" && <>
      <div className="tiles overview-tiles" data-testid="overview-tiles">
        <Link className="tile" href={`/projects/${projectId}?tab=documents`}><strong>{(docs ?? []).length}</strong> {(docs ?? []).length === 1 ? "specification" : "specifications"}<span className="muted small">{(docs ?? []).filter((d) => d.extraction_status === "done").length} read</span></Link>
        <Link className="tile" href={`/projects/${projectId}?tab=requirements`}><strong>{counts.total - counts.rejected}</strong> {counts.total - counts.rejected === 1 ? "requirement" : "requirements"}<span className="muted small">{counts.confirmed} confirmed · {counts.ambiguous} unclear</span></Link>
        {(() => {
          // The plan the work runs on, not merely the newest version (a newer draft may be out of date).
          const inUse = (plans ?? []).find((p) => p.status === "approved");
          const shown = inUse ?? latestPlan;
          const newer = inUse ? (plans ?? []).filter((p) => p.version > inUse.version && ["draft", "awaiting_approval"].includes(p.status)) : [];
          return <Link className="tile" href={shown ? `/projects/${projectId}/plans/${shown.id}` : `/projects/${projectId}?tab=plans`}><strong>{shown ? `Version ${shown.version}` : "No plan"}</strong> {shown ? (inUse ? "of the plan, in use" : "of the plan") : "yet"}
            <span className="muted small">{shown ? STATUS_LABEL[shown.status] ?? shown.status : "not made yet"}{newer.length ? ` · ${newer.length === 1 ? "a newer draft" : "newer drafts"} (version ${newer.map((p) => p.version).join(", ")})` : ""}</span></Link>;
        })()}
        <Link className="tile" href={`/projects/${projectId}?tab=plans`}><strong>{(runs ?? []).length}</strong> {(runs ?? []).length === 1 ? "run of the work" : "runs of the work"}<span className="muted small">{(runs ?? [])[0] ? `latest: ${runState((runs ?? [])[0]!.status).toLowerCase()}` : "none yet"}</span></Link>
      </div>
      <p className="card small" data-testid="inputs-link"><Link href={`/projects/${projectId}/inputs`} className="btn btn-primary">Project inputs</Link>{" "}
        Your documents, pictures, chosen parts and earlier designs in one place; the plan is made from all of it.</p>
      <div className="section-map" data-testid="section-map">
        <div className="group"><h2>Define</h2><div className="links">
          <Link href={`/projects/${projectId}/risks`} className="btn">Intake and risks</Link><Link href={`/projects/${projectId}/wizard`} className="btn">Requirement wizard</Link><Link href={`/projects/${projectId}/concepts`} className="btn">Concepts</Link><Link href={`/projects/${projectId}/trades`} className="btn">Trade studies</Link><Link href={`/projects/${projectId}/stages`} className="btn">Stages</Link></div></div>
        <div className="group"><h2>Design</h2><div className="links">
          <Link href={`/projects/${projectId}/workspace`} className="btn">Workspace</Link><Link href={`/projects/${projectId}/mechanical`} className="btn">Mechanical checks</Link>{me?.role && me.role !== "client" && <><Link href={`/projects/${projectId}/flux`} className="btn">Import existing designs</Link><Link href={`/projects/${projectId}/optimize`} className="btn">Optimize</Link></>}</div></div>
        <div className="group"><h2>Make</h2><div className="links">
          {me?.role && me.role !== "client" && <><Link href={`/projects/${projectId}/manufacturing`} className="btn">Manufacturing routes</Link><Link href={`/projects/${projectId}/assembly`} className="btn">Assembly instructions</Link><Link href={`/projects/${projectId}/dfm`} className="btn">Manufacturing fit</Link><Link href={`/projects/${projectId}/rfqs`} className="btn">RFQs</Link></>}
          <Link href={`/projects/${projectId}/releases`} className="btn">Releases</Link><Link href={`/projects/${projectId}/production`} className="btn">Production</Link><Link href={`/projects/${projectId}/inspection`} className="btn">Inspection plans</Link></div></div>
        <div className="group"><h2>Prove and support</h2><div className="links">
          <Link href={`/projects/${projectId}/validation`} className="btn">Validation</Link><Link href={`/projects/${projectId}/compliance`} className="btn">Compliance</Link><Link href={`/projects/${projectId}/lifecycle`} className="btn">Lifecycle</Link></div></div>
      </div>


      <section className="card small">
        <h3>3D model library</h3>
        <p className="small">Manufacturer STEP models for this project&apos;s parts, checked against their footprints and verified before layouts
          use them. <Link href={`/projects/${projectId}/models`}>Open the model library</Link></p>
      </section>

      </>}
      {tab === "documents" && <>
      <section>
        <h2>Specification documents</h2>
        <table>
          <thead><tr><th>Document</th><th>Extraction</th><th /></tr></thead>
          <tbody>
            {(docs ?? []).slice(0, sp.doc === "all" ? undefined : DOCS_SHOWN).map((d) => {
              const report = (d.extraction_report ?? {}) as ExtractionReport;
              return (
                <tr key={d.id}>
                  <td><strong>{d.title}</strong><div className="muted small">{d.filename} <ScanBadge status={scanOf.get(d.storage_path)?.status} signature={scanOf.get(d.storage_path)?.signature} /></div></td>
                  <td>
                    <span className={`pill pill-${d.extraction_status}`}>{d.extraction_status}</span>
                    {d.extraction_status === "done" && (
                      <div className="small muted">
                        {report.requirements} requirements · {report.model}
                        {report.dropped?.length ? ` · ${report.dropped.length} dropped (citation not verifiable)` : ""}
                      </div>
                    )}
                    {report.error && <div className="small error-text">{report.error}</div>}
                  </td>
                  <td className="right">
                    {canEdit && (
                      <form action={runExtraction.bind(null, projectId, d.id, "project")}>
                        <SubmitButton variant="secondary" pendingText="Extracting… (can take a few minutes)">
                          {d.extraction_status === "pending" ? "Extract requirements" : "Re-extract"}
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!docs?.length && <tr><td colSpan={3} className="muted">Upload the product specification to begin.</td></tr>}
          </tbody>
        </table>
        {(docs ?? []).length > DOCS_SHOWN && sp.doc !== "all" && <p><Link className="btn" href={`/projects/${projectId}?tab=documents&doc=all`}>{`Show all ${(docs ?? []).length} documents`}</Link></p>}
        {canEdit && (
          <form action={uploadDocument.bind(null, projectId)} className="row upload">
            <StagedFileInput name="file" bucket="project-files" prefix={`${projectId}/uploads`} accept=".docx,.pdf,.md,.txt" required ariaLabel="Specification file" />
            <SubmitButton pendingText="Uploading…">Upload</SubmitButton>
          </form>
        )}
        {(docs ?? []).flatMap((d) => ((d.extraction_report ?? {}) as ExtractionReport).open_questions ?? []).length > 0 && (
          <details className="card">
            <summary>Open questions raised during extraction</summary>
            <ul>{(docs ?? []).flatMap((d) => (((d.extraction_report ?? {}) as ExtractionReport).open_questions ?? [])
              .map((q, i) => <li key={`${d.id}-${i}`}>{q.question}{q.blockId && <span className="muted small"> [{q.blockId}]</span>}</li>))}</ul>
          </details>
        )}
      </section>

      </>}
      {tab === "requirements" && <>
      <section>
        <h2>Requirements <HelpTip topic="requirements" /></h2>
        <p className="muted small">
          {counts.total} total · {counts.confirmed} confirmed · {counts.ambiguous} ambiguous · {counts.rejected} rejected.
          Every requirement links to the exact text it came from.
        </p>
        {canEdit && (counts.extracted > 0 || counts.ambiguous > 0) && (
          <div className="card stack" data-testid="bulk-review">
            <p className="small"><strong>Review in bulk.</strong> Sign-off of S0 asks for every requirement to be confirmed or rejected.
              Extracted requirements were read as clear; ambiguous ones carry the reason in their notes, which stay with them when confirmed,
              so the plan still sees the doubt. Reject the ones that do not apply first, one by one below{sp.doc ? " (this document only)" : ""}.</p>
            <div className="row">
              {counts.extracted > 0 && <form action={bulkReviewRequirements.bind(null, projectId, "extracted", "confirmed")}>{sp.doc && <input type="hidden" name="doc" value={sp.doc} />}
                <button type="submit">Confirm all {sp.doc ? "" : `${counts.extracted} `}extracted</button></form>}
              {counts.ambiguous > 0 && <form action={bulkReviewRequirements.bind(null, projectId, "ambiguous", "confirmed")}>{sp.doc && <input type="hidden" name="doc" value={sp.doc} />}
                <button type="submit" className="secondary">Confirm all {sp.doc ? "" : `${counts.ambiguous} `}ambiguous as written</button></form>}
            </div>
          </div>
        )}
        <form method="get" className="row filters" data-testid="req-filters">
          <input type="hidden" name="tab" value="requirements" />
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search text or REQ code" aria-label="Search requirements" style={{ flex: 1, minWidth: 200 }} />
          <select name="status" defaultValue={sp.status ?? ""} aria-label="Status filter"><option value="">All statuses</option>
            {["extracted", "confirmed", "ambiguous", "rejected"].map((x) => <option key={x}>{x}</option>)}</select>
          <select name="doc" defaultValue={sp.doc ?? ""} aria-label="Document filter"><option value="">All documents</option>
            {(docs ?? []).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select>
          <button className="btn" type="submit">Filter</button>
          {(sp.q || sp.status || sp.doc) && <Link className="btn btn-link" href={`/projects/${projectId}?tab=requirements`}>Clear</Link>}
        </form>
        <p className="small muted" data-testid="req-page">{shown.length ? `Showing ${(pageNo - 1) * PAGE + 1}–${(pageNo - 1) * PAGE + shown.length} of ${filtered.length}` : `None of ${counts.total} match`}</p>
        <table className="reqs">
          <thead><tr><th>Ref</th><th>Requirement</th><th>Source</th><th>Status</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={r.status === "rejected" ? "rejected" : ""}>
                <td className="mono">{r.ref_code}<div className="muted small">{r.kind} · {r.priority}</div></td>
                <td>{r.text}{r.notes && <div className="small warn-text">Open: {r.notes}</div>}</td>
                <td className="small">
                  <details>
                    <summary>{docTitle.get(r.document_id)} § {r.source_section}{r.source_page ? `, p.${r.source_page}` : ""}</summary>
                    <blockquote>{r.source_excerpt}</blockquote>
                    <span className="muted mono">{r.block_id}</span>
                  </details>
                </td>
                <td>
                  <span className={`pill pill-${r.status}`}>{r.status}</span>
                  {canEdit && (
                    <div className="row tight">
                      {r.status !== "confirmed" && (
                        <form action={setRequirementStatus.bind(null, projectId, r.id, "confirmed")}>
                          <button className="btn btn-link" type="submit">Confirm</button>
                        </form>
                      )}
                      {r.status !== "rejected" && (
                        <form action={setRequirementStatus.bind(null, projectId, r.id, "rejected")}>
                          <button className="btn btn-link" type="submit">Reject</button>
                        </form>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!reqs?.length && <tr><td colSpan={4} className="muted">No requirements yet.</td></tr>}
          </tbody>
        </table>
        {pages > 1 && <nav className="row pager" aria-label="Requirement pages">
          {pageNo > 1 && <Link className="btn" href={pageHref(pageNo - 1)}>← Previous</Link>}
          <span className="small muted">Page {pageNo} of {pages}</span>
          {pageNo < pages && <Link className="btn" href={pageHref(pageNo + 1)}>Next →</Link>}</nav>}
      </section>

      </>}
      {tab === "plans" && <>
      <section>
        <h2>Plans</h2>
        <ul className="list">
          {(plans ?? []).map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${projectId}/plans/${p.id}`}><strong>Plan v{p.version}</strong></Link>
              <span className={`pill pill-${p.status}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
              <span className="muted small"> {(p.generator as { model?: string })?.model}</span>
              {p.summary && <div className="muted small">{p.summary}</div>}
            </li>
          ))}
          {!plans?.length && <li className="muted">No plans yet.</li>}
        </ul>
        {canEdit && (
          <form action={createPlan.bind(null, projectId, "project")}>
            <SubmitButton disabled={counts.total - counts.rejected === 0} pendingText="Generating plan… (can take a few minutes)">
              Generate plan from requirements
            </SubmitButton>
            <CostHint e={planCost?.fresh ?? (genCost ?? undefined)} />
          </form>
        )}
      </section>

      <section>
        <h2>Runs</h2>
        <ul className="list">
          {(runs ?? []).map((r) => (
            <li key={r.id}>
              <Link href={`/projects/${projectId}/runs/${r.id}`}><strong>{r.name || "Run"}</strong></Link>
              <span className={`pill pill-${r.status}`}>{r.status}</span>
              <span className="muted small"> plan v{(r.plans as unknown as { version: number }).version} · {r.mode} · {new Date(r.created_at).toLocaleString()}</span>
              {(r.report as { headline?: string } | null)?.headline && <div className="small">{(r.report as { headline: string }).headline}</div>}
            </li>
          ))}
          {!runs?.length && <li className="muted">No runs yet. Approve a plan, then authorize a run from the plan page.</li>}
        </ul>
      </section>

      </>}
      {tab === "standards" && <>
      <section>
        <h2>Standards and references</h2>
        <p className="small muted">Which standards apply to this product, and why. Engineers propose; an owner or reviewer confirms.
          The assistant and design tasks cite these. <Link href={`/knowledge?project=${projectId}`}>Search the knowledge base with this project&apos;s sources</Link></p>
        <table className="small" data-testid="project-standards">
          <thead><tr><th>Standard</th><th>Applicability</th><th>Why</th><th>Status</th></tr></thead>
          <tbody>
            {(projectStandards ?? []).map((ps) => {
              const st = ps.standards as unknown as { identifier: string; title: string; edition: string | null; license: License; review_status: string };
              return (
                <tr key={ps.id}>
                  <td><span className="mono">{st.identifier}</span> {st.title}
                    <div className="muted">{st.edition ? `edition ${st.edition}` : "edition unconfirmed"} <LicenseFlag license={st.license} /></div></td>
                  <td>{APPLICABILITY[ps.applicability]}</td>
                  <td>{ps.rationale}</td>
                  <td><span className={`pill pill-${ps.status === "confirmed" ? "complete" : "awaiting_approval"}`}>{ps.status}</span>
                    {ps.status === "proposed" && (me?.role === "owner" || me?.role === "reviewer") && (
                      <form action={confirmStandard.bind(null, projectId, ps.id)}><button className="btn btn-link" type="submit">Confirm</button></form>
                    )}</td>
                </tr>
              );
            })}
            {!projectStandards?.length && <tr><td colSpan={4} className="muted">No standards recorded for this project yet.</td></tr>}
          </tbody>
        </table>
        {canEdit && (
          <form action={proposeStandard.bind(null, projectId)} className="row upload">
            <select name="standard_id" required aria-label="Standard" defaultValue="">
              <option value="" disabled>Standard…</option>
              {(allStandards ?? []).map((s) => <option key={s.id} value={s.id}>{s.identifier} — {s.title.slice(0, 60)}</option>)}
            </select>
            <select name="applicability" aria-label="Applicability" defaultValue="applies">
              {Object.entries(APPLICABILITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input name="rationale" required placeholder="Why (market, product scope, a requirement)" aria-label="Why it applies" style={{ flex: 1, minWidth: 200 }} />
            <SubmitButton pendingText="Saving…">Propose</SubmitButton>
          </form>
        )}
        <h3>Project sources</h3>
        <ul className="list small" data-testid="project-sources">
          {(projectSources ?? []).map((s) => (
            <li key={s.id}><Link href={`/knowledge/sources/${s.id}`}><strong>{s.identifier ? `${s.identifier} — ` : ""}{s.title}</strong></Link>
              <span className="muted"> {s.publisher} · {s.indexed_chunks} excerpt(s)</span> <LicenseFlag license={s.license as License} />
              <span className={`pill pill-${s.status === "verified" ? "complete" : "awaiting_approval"}`}>{s.status}</span></li>
          ))}
          {!projectSources?.length && <li className="muted">Datasheets, licensed standards and NDA documents for this project only.</li>}
        </ul>
        {canEdit && <details><summary>Add a project source</summary><SourceForm projectId={projectId} heading="Add a source to this project" /></details>}
      </section>

      </>}
      {tab === "team" && <>
      <section id="members">
        <h2>People</h2>
        <p className="small muted">{roleCounts.map(([r, n]) => `${n} ${r}${n > 1 ? "s" : ""}`).join(" · ")}. Clients see the workspace only:
          requirements, the checklist, results and checks, and the chat. They approve or return work at approval stops, and never see
          runs, worker logs, costs or the audit trail.</p>
        {isOwner && (
          <>
            {!!invitations?.length && (
              <table className="small" data-testid="invitations">
                <thead><tr><th>Invited</th><th>Role</th><th>Status</th></tr></thead>
                <tbody>{invitations.map((i) => (
                  <tr key={i.id}><td>{i.email}</td><td>{i.role}</td><td>{i.accepted_at ? `joined ${new Date(i.accepted_at).toLocaleDateString()}` : "waiting for sign-up"}</td></tr>
                ))}</tbody>
              </table>
            )}
            <form action={inviteMember.bind(null, projectId)} className="row upload">
              <input type="email" name="email" required placeholder="name@company.com" aria-label="Email to invite" />
              <select name="role" aria-label="Role" defaultValue="client">
                <option value="client">Client</option>
                <option value="reviewer">Reviewer</option>
                <option value="engineer">Engineer</option>
                <option value="viewer">Viewer</option>
              </select>
              <SubmitButton pendingText="Inviting…">Invite</SubmitButton>
            </form>
          </>
        )}
      </section>
      </>}
    </main>
  );
}
