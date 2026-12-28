// CEO Notes, under Company (spec section 25): the CEO's own notebook as sticky notes on a board. Thoughts, ideas and
// reminders that are not yet a task. They are the CEO's alone: no agent reads them, and nothing here goes into a prompt.
import { ListPlus, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { NOTE_COLORS, NOTE_COLOR_NAMES, boardSize, matchingNotes, notePlaces, type Place } from "../../shared/workforce/notes";
import type { TeamOp } from "../../shared/workforce/ops";
import { newId } from "../../shared/workforce/team";
import { CEO_NOTE_MAX, type CeoNote } from "../../shared/workforce/types";
import { attempt, draftTask, useShell } from "./ui";

const UNDO_MS = 6000;
const COLOR_LABEL = { yellow: "Yellow", pink: "Pink", blue: "Blue", green: "Green", orange: "Orange", purple: "Purple" } as const;

export function CeoNotes({ state }: { state: WorkforceState }) {
  const shell = useShell();
  const notes = state.team.ceoNotes ?? [];
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  /** The note being dragged, and where it is now. */
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  /** The notes that were moved, the last on top. Kept while the page is open. */
  const [raised, setRaised] = useState<string[]>([]);
  /** The note to put the cursor in: the one just added. */
  const [fresh, setFresh] = useState("");
  /** The note just deleted, for one Undo. */
  const [gone, setGone] = useState<{ note: CeoNote; index: number } | null>(null);
  const grab = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);
  const edit = (op: TeamOp) => attempt(window.workforce.edit(op), setError);
  useEffect(() => {
    if (!gone) return;
    const t = setTimeout(() => setGone(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [gone]);

  const places = notePlaces(notes);
  const at = (n: CeoNote): Place => (drag?.id === n.id ? drag : places.get(n.id)!);
  const size = boardSize(drag ? notes.map((n) => (n.id === drag.id ? { ...n, x: drag.x, y: drag.y } : n)) : notes);
  const matching = matchingNotes(notes, query);
  const add = async () => {
    const id = newId();
    if (await edit({ type: "note.save", note: { id, text: "" } })) { setFresh(id); setQuery(""); }
  };
  const remove = async (n: CeoNote) => {
    const index = notes.indexOf(n);
    // A note that was never moved keeps the place it had when it comes back.
    if (await edit({ type: "note.delete", id: n.id })) setGone({ note: { ...n, ...places.get(n.id)! }, index });
  };
  const undo = async () => {
    if (gone && (await edit({ type: "note.restore", ...gone }))) setGone(null);
  };
  const down = (e: ReactPointerEvent<HTMLElement>, n: CeoNote) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("textarea, button")) return;
    const p = places.get(n.id)!;
    grab.current = { id: n.id, dx: e.clientX - p.x, dy: e.clientY - p.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setRaised((all) => [...all.filter((x) => x !== n.id), n.id]);
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g) return;
    g.moved = true;
    setDrag({ id: g.id, x: Math.max(0, Math.round(e.clientX - g.dx)), y: Math.max(0, Math.round(e.clientY - g.dy)) });
  };
  const up = () => {
    const g = grab.current;
    grab.current = null;
    if (g?.moved && drag) void edit({ type: "note.move", id: drag.id, x: drag.x, y: drag.y }).then(() => setDrag(null));
    else setDrag(null);
  };

  return (
    <div className="wf notes-page" data-ceo-notes>
      <div className="wf-bar">
        <button type="button" className="btn primary" onClick={() => void add()}><Plus size={14} />Add note</button>
        <p>Your own notes: thoughts, ideas and reminders that are not yet a task. Drag a note to move it. No agent reads these.</p>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search notes" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
        </label>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      <div className="board-wrap" data-board>
        {notes.length === 0 && <p className="empty">No notes yet. Press “Add note” and write the first one.</p>}
        <div className="board" style={{ width: size.width, height: size.height }}>
          {notes.map((n) => {
            const p = at(n), z = raised.indexOf(n.id);
            return (
              <div key={n.id} className={`sticky${drag?.id === n.id ? " dragging" : ""}${matching.has(n.id) ? "" : " dim"}`} data-note={n.text.split("\n")[0].slice(0, 60)} data-note-id={n.id} data-color={n.color ?? "yellow"}
                style={{ left: p.x, top: p.y, background: NOTE_COLORS[n.color ?? "yellow"], zIndex: drag?.id === n.id ? 1000 : z + 1 }}
                onPointerDown={(e) => down(e, n)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                <NoteText note={n} focus={fresh === n.id} onSave={(text) => void edit({ type: "note.save", note: { id: n.id, text } })} />
                <div className="sticky-tools">
                  <span className="sticky-colors" role="radiogroup" aria-label="Colour">
                    {NOTE_COLOR_NAMES.map((c) => (
                      <button key={c} type="button" role="radio" aria-checked={(n.color ?? "yellow") === c} aria-label={COLOR_LABEL[c]} title={COLOR_LABEL[c]} style={{ background: NOTE_COLORS[c] }}
                        onClick={() => void edit({ type: "note.color", id: n.id, color: c })} />
                    ))}
                  </span>
                  <button type="button" className="sticky-btn" aria-label="Make it a task" title="Make it a task. The note stays." onClick={() => { draftTask({ text: n.text }); shell.go("tasks", "live"); }}><ListPlus size={14} /></button>
                  <button type="button" className="sticky-btn" aria-label="Delete note" title="Delete" onClick={() => void remove(n)}><Trash2 size={13} /></button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {gone && <div className="toast" role="status">Note deleted<button type="button" onClick={() => void undo()}>Undo</button></div>}
    </div>
  );
}

/** The text of a note, edited where it is and saved when the cursor leaves it. */
function NoteText({ note, focus, onSave }: { note: CeoNote; focus: boolean; onSave(text: string): void }) {
  const [text, setText] = useState(note.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(note.text), [note.text]);
  useEffect(() => { if (focus) box.current?.focus(); }, [focus]);
  return (
    <textarea ref={box} aria-label="Note" placeholder="Write a note" maxLength={CEO_NOTE_MAX} value={text} onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (text.trim() !== note.text) onSave(text); }} />
  );
}
