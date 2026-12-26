import { useEffect, useRef, useState } from "react";
import { priorities } from "../shared/planner";
import type { Item, Kind, List, Priority } from "../shared/types";
import { toField } from "./format";

interface Props {
  item: Item;
  isNew: boolean;
  lists: List[];
  onSave(item: Item): void;
  onDelete(): void;
  onClose(): void;
}

export function Editor({ item, isNew, lists, onSave, onDelete, onClose }: Props) {
  const [draft, setDraft] = useState(item);
  const [date, setDate] = useState(item.date === null ? "" : toField(item.date));
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const parsedDate = date ? new Date(date).getTime() : null;
  const problem = !draft.title.trim() ? "Give it a title." : draft.kind === "appointment" && parsedDate === null ? "An appointment needs a date and time." : null;
  const set = (patch: Partial<Item>) => setDraft({ ...draft, ...patch });

  return (
    <dialog ref={ref} aria-label={isNew ? "New item" : "Edit item"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!problem) onSave({ ...draft, title: draft.title.trim(), date: parsedDate }); }}>
        <h2>{isNew ? "New item" : "Edit item"}</h2>
        <div className="seg" role="radiogroup" aria-label="Kind">
          {(["task", "appointment"] as Kind[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={draft.kind === k} onClick={() => set({ kind: k })}>{k === "task" ? "To-do" : "Appointment"}</button>
          ))}
        </div>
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
          <label>Project
            <select className="field" value={draft.listId ?? ""} onChange={(e) => set({ listId: e.target.value || null })}>
              <option value="">None</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        </div>
        <label>Notes<textarea className="field" rows={4} placeholder="Paste a Meet, Zoom or Teams link to get a Join button" value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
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
