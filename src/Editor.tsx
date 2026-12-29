import { useEffect, useRef, useState } from "react";
import { priorities } from "../shared/planner";
import type { Item, List, Priority } from "../shared/types";
import { toField } from "./format";

interface Props {
  item: Item;
  isNew: boolean;
  lists: List[];
  /** The projects a task can belong to: those that are not archived. */
  projects: { id: string; name: string }[];
  onSave(item: Item): void;
  onDelete(): void;
  onClose(): void;
}

export function Editor({ item, isNew, lists, projects, onSave, onDelete, onClose }: Props) {
  const [draft, setDraft] = useState(item);
  const [date, setDate] = useState(item.date === null ? "" : toField(item.date));
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const parsedDate = date ? new Date(date).getTime() : null;
  const problem = !draft.title.trim() ? "Give it a title." : draft.kind === "appointment" && parsedDate === null ? "An appointment needs a date and time." : null;
  const set = (patch: Partial<Item>) => setDraft({ ...draft, ...patch });
  // A task stays a task and an appointment an appointment (spec section 31).
  const task = draft.kind === "task";
  const heading = `${isNew ? "New" : "Edit"} ${task ? "task" : "appointment"}`;
  const project = projects.some((p) => p.id === draft.projectId) ? draft.projectId! : "";

  const listPick = (
    <label>List
      <select className="field" aria-label="List" value={draft.listId ?? ""} onChange={(e) => set({ listId: e.target.value || null })}>
        <option value="">None</option>
        {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
  return (
    <dialog ref={ref} aria-label={heading} data-kind={draft.kind} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!problem) { const { projectId: _, ...rest } = draft; onSave({ ...rest, title: draft.title.trim(), date: parsedDate, ...(task && project ? { projectId: project } : {}) }); } }}>
        <h2>{heading}</h2>
        <label>Title<input className="field" autoFocus maxLength={500} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label>{draft.kind === "task" ? "Due (optional)" : "Starts"}<input className="field" type="datetime-local" max="9999-12-31T23:59" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="pair">
          <label>Priority
            <select className="field" value={draft.priority} onChange={(e) => {
              const priority = e.target.value as Priority;
              set({ priority, pinned: draft.pinned || priority === "high" || priority === "critical" });
            }}>
              {priorities.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
            </select>
          </label>
          {task ? (
            <label>Project
              <select className="field" aria-label="Project" value={project} onChange={(e) => set({ projectId: e.target.value || undefined })}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          ) : listPick}
        </div>
        {task && lists.length > 0 && listPick}
        <label>Notes<textarea className="field" rows={4} placeholder={task ? "What is to be done, and what a good result looks like" : "Paste a Meet, Zoom or Teams link to get a Join button"} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <footer>
          {!isNew && <button type="button" className="btn danger" onClick={onDelete}>Delete</button>}
          <span className="problem" role="status">{problem}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!!problem}>{isNew ? "Add" : "Save"}</button>
        </footer>
      </form>
    </dialog>
  );
}
