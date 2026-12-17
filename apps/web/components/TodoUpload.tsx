"use client";
import { useRef } from "react";
import { InputsUpload } from "./InputsUpload";

/** A button that opens the page's one upload pop-up (items tick off while it is open, so it must not live inside an item). */
export function OpenTodoUpload({ label }: { label: string }) {
  return <button type="button" className="btn btn-small" onClick={() => (document.getElementById("todo-upload") as HTMLDialogElement | null)?.showModal()}>{label}</button>;
}

/** "Upload files" on the To do page: the parts upload in a pop-up, so files and whole folders go in without leaving the list. */
export function TodoUpload({ projectId, label, title, hint, close }: { projectId: string; label: string; title: string; hint: string; close: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="btn btn-small" onClick={() => ref.current?.showModal()}>{label}</button>
      <dialog id="todo-upload" ref={ref} className="card todo-upload" aria-label={title} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
        <div className="row tight" style={{ justifyContent: "space-between" }}>
          <h2>{title}</h2>
          <button type="button" className="btn btn-small btn-secondary" onClick={() => ref.current?.close()}>{close}</button>
        </div>
        <p className="small muted">{hint}</p>
        <InputsUpload projectId={projectId} mode="partfiles" />
      </dialog>
    </>
  );
}
