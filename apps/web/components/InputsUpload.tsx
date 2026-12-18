"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { addPartPackage, addReference, addSpecification, identifyPartFiles, type UploadOutcome } from "@/app/projects/[projectId]/inputs/actions";
import { KICAD_FILE, looksLikeDrawing, partFileKind, partFileRole } from "@/lib/reference-kinds";
import { FilePicker } from "./FilePicker";
import { useLocale } from "./LocaleProvider";
import { uploadWords } from "@/lib/upload-words";
import { translateNotice } from "@/lib/notice-words";


/**
 * Several files at once for the project inputs. Each file goes from the browser to the project's staging folder (large
 * files never pass through the web server), then a server action checks and stores it: specifications as documents,
 * everything else as numbered references. Part files (mode "part") are attached to the part, their kind worked out from
 * the file (STEP: 3D model, PDF: datasheet); prior-work files (mode "prior") are stored as prior designs.
 */
/** Compressed files: unpacked wherever they are dropped (except prior work, where a ZIP is a design export), and the
 * datasheets and 3D models inside become part files that are read and recorded as parts. */
const ARC = ".zip,.7z,.rar,.tar,.gz,.tgz,.bz2,.tbz2,.xz,.txz";
const IS_ARCHIVE = /\.(zip|7z|rar|tar|gz|tgz|bz2|tbz2?|xz|txz)$/i;
const ACCEPT: Record<string, string> = {
  specification: ".docx,.pdf,.md,.txt", reference: `.png,.jpg,.jpeg,.webp,.gif,.pdf,${ARC}`, model: `.stl,.step,.stp,${ARC}`,
  partfiles: `.pdf,.step,.stp,.stl,.igs,.iges,.wrl,.x_t,.x_b,.kicad_sym,.kicad_mod,.docx,.txt,.md,${ARC}`,
  part: `.pdf,.step,.stp,.stl,.igs,.iges,.kicad_sym,.kicad_mod,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.txt,.md,.csv,${ARC}`,
  prior: ".pdf,.step,.stp,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.zip,.txt,.md,.csv",
};

/** The folder a file came in (its nearest folder), which usually names the part: files from one folder go together. */
function folderOf(f: File): string | undefined {
  const path = ((f as File & { relativePath?: string }).relativePath || f.webkitRelativePath || "").split("/").slice(0, -1);
  return path.length ? path[path.length - 1] : undefined;
}

export function InputsUpload({ projectId, mode, kinds, partId, partLabel }: {
  projectId: string; mode: "specification" | "reference" | "part" | "prior" | "model" | "partfiles"; kinds?: [string, string][]; partId?: string; partLabel?: string;
}) {
  const router = useRouter();
  const locale = useLocale();
  const U = uploadWords(locale);
  const [lines, setLines] = useState<{ text: string; ok: boolean | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<File[]>([]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const nda = data.get("nda") === "on";
    // A folder can hold anything: keep the types this box takes (specifications are explained one by one below).
    const exts = (ACCEPT[mode] ?? "").split(",").map((x) => x.trim().toLowerCase());
    const takes = (f: File) => mode === "specification" || exts.some((x) => f.name.toLowerCase().endsWith(x));
    const files = picked.filter(takes);
    const skipped = picked.length - files.length;
    // Part folders: every file left out is named with what it is and why (a Blender model, another CAD tool's library).
    const leftLines = mode === "partfiles" || mode === "part"
      ? picked.filter((f) => !takes(f)).map((f) => { const r = partFileRole(f.name); return { text: `${f.name}: ${r.type}, ${r.how}`, ok: null as boolean | null }; }) : [];
    if (!files.length) { setLines([{ text: picked.length ? U.noneOfType(picked.length, ACCEPT[mode] ?? "") : U.chooseFirst, ok: false }]); setPicked([]); return; }
    const kind = String(data.get("kind") ?? "mockup"), note = String(data.get("note") ?? ""), title = String(data.get("title") ?? "");
    setBusy(true);
    setLines([...files.map((f) => ({ text: U.waiting(f.name), ok: null as boolean | null })),
      ...(leftLines.length ? leftLines : skipped ? [{ text: U.leftOut(skipped), ok: null }] : [])]);
    const supabase = createClient();
    const set = (i: number, text: string, ok: boolean | null) => setLines((l) => l.map((x, j) => (j === i ? { text, ok } : x)));
    let unpacked = 0;
    for (const [i, f] of files.entries()) {
      if (mode === "specification" && !/\.(docx|pdf|md|markdown|txt)$/i.test(f.name)) {
        set(i, /\.(zip|json|edif|d356|ipc2581c|step|stp|csv|cad)$/i.test(f.name)
          ? U.looksCad(f.name) : U.notSpec(f.name), false);
        continue;
      }
      set(i, U.uploadingFile(f.name, f.size), null);
      const path = `${projectId}/uploads/${crypto.randomUUID()}/${f.name.replace(/[^\w.-]+/g, "_").slice(-120) || "file"}`;
      const { error } = await supabase.storage.from("project-files").upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
      if (error) { set(i, U.couldNotUpload(f.name, error.message), false); continue; }
      set(i, U.checking(f.name), null);
      const ref = `project-files:${path}`;
      let r: UploadOutcome;
      try {
        r = mode === "specification" ? await addSpecification(projectId, ref, f.name, f.type)
          : mode !== "prior" && IS_ARCHIVE.test(f.name) ? (unpacked++, await addPartPackage(projectId, ref, f.name, f.type, folderOf(f), nda))
          : mode === "partfiles" ? await addReference(projectId, ref, f.name, f.type,
              looksLikeDrawing(f.name) ? "drawing" : KICAD_FILE.test(f.name) ? "other" : /\.(pdf|docx|txt|md)$/i.test(f.name) ? "datasheet" : partFileKind(f.name),
              `${KICAD_FILE.test(f.name) ? `${partFileRole(f.name).type}: ` : ""}${f.name.replace(/\.[^.]+$/, "")}`,
              folderOf(f) ? `From the package ${folderOf(f)}` : "", undefined, nda)
          : mode === "part" ? await addReference(projectId, ref, f.name, f.type, partFileKind(f.name), `${partLabel ?? U.part}: ${f.name.replace(/\.[^.]+$/, "")}`, note, partId, nda)
          : mode === "prior" ? await addReference(projectId, ref, f.name, f.type, "prior_design", files.length === 1 ? title : "", note)
          : mode === "model" ? await addReference(projectId, ref, f.name, f.type, "model_3d", files.length === 1 ? title : "", note)
          : await addReference(projectId, ref, f.name, f.type, kind, files.length === 1 ? title : "", note);
      } catch (err) {
        r = { ok: false, message: `${f.name}: ${(err as Error).message}` };
      }
      // What the file was taken as, and what the design work does with it.
      const role = (mode === "partfiles" || mode === "part") && r.ok && !IS_ARCHIVE.test(f.name) ? partFileRole(f.name) : null;
      set(i, `${translateNotice(r.message, locale)}${role ? ` (${role.type}: ${role.how})` : ""}`, r.ok);
    }
    if (mode === "partfiles" || unpacked > 0) {
      setLines((l) => [...l, { text: U.reading, ok: null }]);
      let r: UploadOutcome;
      try { r = await identifyPartFiles(projectId); } catch (err) { r = { ok: false, message: (err as Error).message }; }
      setLines((l) => [...l.slice(0, -1), { text: translateNotice(r.message, locale), ok: r.ok }]);
    }
    setBusy(false);
    setPicked([]);
    form.reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="stack" data-testid={mode === "part" ? `upload-part-${partLabel}` : `upload-${mode}`}>
      {mode === "reference" && (
        <div className="grid2">
          <label>{U.kind}<select name="kind" defaultValue="mockup" aria-label={U.kindLabel}>{(kinds ?? []).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>{U.titleOne}<input name="title" aria-label={U.refTitle} /></label>
          <label className="span2">{U.whatShows}<textarea name="note" rows={2} aria-label={U.refNote} /></label>
        </div>
      )}
      {mode === "model" && (
        <label>{U.partNameOne}<input name="title" aria-label={U.modelPartName} placeholder={U.frontBezel} /></label>
      )}
      {mode === "prior" && (
        <div className="grid2">
          <label>{U.titleOne}<input name="title" aria-label={U.priorTitle} /></label>
          <label className="span2">{U.whereFrom}<textarea name="note" rows={2} aria-label={U.priorNote} /></label>
        </div>
      )}
      {(mode === "partfiles" || mode === "part") && (
        <label className="small nda-check"><input type="checkbox" name="nda" /> <strong>{U.nda}</strong><br /><span className="muted">{U.ndaHint}</span></label>
      )}
      <FilePicker label={mode === "part" ? U.filesFor(partLabel ?? "") : U.pickerLabel[mode] ?? U.pickerLabel.reference!} files={picked} onChange={setPicked} disabled={busy}
        accept={ACCEPT[mode]} />
      <div className="row">
        <button className={`btn ${mode === "part" ? "btn-secondary" : "btn-primary"}`} type="submit" disabled={busy} aria-busy={busy}>
          {busy ? U.uploading : U.submit[mode] ?? U.submit.reference}</button>
      </div>
      {!!lines.length && <ul className="small" data-testid={`upload-${mode}-status`}>{lines.map((l, i) => <li key={i} className={l.ok === false ? "error-text" : l.ok ? "" : "muted"}>{l.text}</li>)}</ul>}
    </form>
  );
}
