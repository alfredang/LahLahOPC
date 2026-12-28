// CEO Notes, under Company (spec section 24): the CEO's own notebook. Thoughts, ideas and reminders that are not yet a task.
// They are the CEO's alone: no agent reads them, and nothing here goes into a prompt.
import { ListPlus, Pencil, Pin, PinOff, Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { TeamOp } from "../../shared/workforce/ops";
import { newCeoNote, searchCeoNotes, sortedCeoNotes } from "../../shared/workforce/team";
import { CEO_NOTE_MAX, type CeoNote } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { attempt, clock, draftTask, useShell } from "./ui";

export function CeoNotes({ state }: { state: WorkforceState }) {
  const shell = useShell();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const edit = (op: TeamOp) => attempt(window.workforce.edit(op), setError);
  const all = state.team.ceoNotes ?? [];
  const shown = sortedCeoNotes(searchCeoNotes(all, query));
  const add = async () => {
    if (text.trim() && (await edit({ type: "note.save", note: { id: newCeoNote().id, text } }))) setText("");
  };
  const save = async () => {
    if (editing && (await edit({ type: "note.save", note: editing }))) setEditing(null);
  };
  const row = (n: CeoNote) => (editing?.id === n.id ? (
    <li key={n.id} className="note editing">
      <textarea className="field" aria-label="Note" rows={4} maxLength={CEO_NOTE_MAX} autoFocus value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
      <div className="buttons">
        <button type="button" className="btn primary" disabled={!editing.text.trim()} onClick={() => void save()}>Save note</button>
        <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </li>
  ) : (
    <li key={n.id} className={`note${n.pinned ? " pinned" : ""}`} data-note={n.text.split("\n")[0].slice(0, 60)} data-pinned={n.pinned || undefined}>
      <p className="note-text">{n.text}</p>
      <div className="note-foot">
        <small>{n.pinned ? "Pinned · " : ""}{clock(n.at)}</small>
        <button type="button" className="btn slim" onClick={() => { draftTask({ text: n.text }); shell.go("tasks", "live"); }}><ListPlus size={13} />Make it a task</button>
        <button type="button" className="icon" aria-label={n.pinned ? "Unpin note" : "Pin note"} title={n.pinned ? "Unpin" : "Pin to the top"} aria-pressed={n.pinned === true} onClick={() => void edit({ type: "note.pin", id: n.id, pinned: !n.pinned })}>{n.pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
        <button type="button" className="icon" aria-label="Edit note" title="Edit" onClick={() => setEditing({ id: n.id, text: n.text })}><Pencil size={15} /></button>
        <ConfirmButton label="Delete" onConfirm={() => void edit({ type: "note.delete", id: n.id })} />
      </div>
    </li>
  ));
  return (
    <div className="wf" data-ceo-notes>
      <div className="wf-bar">
        <p>Your own notebook: thoughts, ideas and reminders that are not yet a task. No agent reads these.</p>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search notes" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
        </label>
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <textarea className="field" rows={2} aria-label="New note" placeholder="Write a note" maxLength={CEO_NOTE_MAX} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void add(); } }} />
        <div className="composer-row">
          <span className="problem" role="status">{error}</span>
          <button className="btn primary" disabled={!text.trim()}>Add note</button>
        </div>
      </form>
      {shown.length === 0 ? <p className="empty">{all.length === 0 ? "No notes yet." : "No matches."}</p> : <ul className="notes">{shown.map(row)}</ul>}
    </div>
  );
}
