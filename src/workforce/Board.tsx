// The Kanban board: one column per status. Drag a card to another column, or open it to edit.
import { Flag, MessageSquare } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { EVERYONE, crewById } from "../../shared/workforce/teams";
import { STATUSES, id8, type Card, type CardStatus } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { projectById } from "../../shared/workforce/team";
import { Modal, ProjectPick, attempt, clock, nameOf, reportProblem } from "./ui";

export const STATUS_NAME: Record<CardStatus, string> = { triage: "Triage", todo: "To do", running: "Running", blocked: "Blocked", review: "Review", done: "Done" };

export function Board({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [open, setOpen] = useState<string | null>(null);
  const [over, setOver] = useState<CardStatus | null>(null);
  const [error, setError] = useState("");
  const card = team.cards.find((c) => c.id === open);
  const move = (id: string, status: CardStatus) => {
    const c = team.cards.find((x) => x.id === id);
    if (c && c.status !== status) void attempt(window.workforce.edit({ type: "card.move", id, status }), setError);
  };

  return (
    <>
      {error && <p className="run-error" role="alert">{error}</p>}
      <div className="board">
        {STATUSES.map((status) => {
          const cards = team.cards.filter((c) => c.status === status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return (
            <section key={status} className={`column${over === status ? " over" : ""}`} aria-label={STATUS_NAME[status]} data-status={status}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(status); }}
              onDragLeave={() => setOver((s) => (s === status ? null : s))}
              onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData("text/plain"), status); }}>
              <h3>{STATUS_NAME[status]}<span className="count">{cards.length || ""}</span></h3>
              {cards.map((c) => (
                <button key={c.id} type="button" className="kcard" draggable data-card={c.id}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.id); e.dataTransfer.effectAllowed = "move"; }}
                  onClick={() => setOpen(c.id)}>
                  <span className="kcard-title">{c.title}</span>
                  <span className="kcard-meta">
                    <span className="clip">{nameOf(team, c.assigneeId) || "No one yet"}</span>
                    {crewById(team, c.teamId).id !== EVERYONE && <span className="tag clip">{crewById(team, c.teamId).name}</span>}
                    {projectById(team, c.projectId) && <span className="tag clip" data-card-project>{projectById(team, c.projectId)!.name}</span>}
                    {c.comments.length > 0 && <span><MessageSquare size={11} /> {c.comments.length}</span>}
                  </span>
                </button>
              ))}
            </section>
          );
        })}
      </div>
      {card && <CardEditor key={card.id} card={card} state={state} onClose={() => setOpen(null)} />}
    </>
  );
}

function CardEditor({ card, state, onClose }: { card: Card; state: WorkforceState; onClose(): void }) {
  const { team } = state;
  const [draft, setDraft] = useState(card);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const crew = crewById(team, card.teamId);
  const set = (patch: Partial<Card>) => setDraft({ ...draft, ...patch });
  // The run that produced the result, so a report can name it.
  const run = state.runs.find((r) => r.origin === "card" && r.status === "succeeded" && r.input.startsWith(`Card ${id8(card.id)}:`));
  const save = async () => {
    if (await attempt(window.workforce.edit({ type: "card.save", card: draft }), setError)) onClose();
  };
  const addComment = async () => {
    if (await attempt(window.workforce.edit({ type: "card.comment", id: card.id, text: comment }), setError)) setComment("");
  };
  return (
    <Modal title="Card" wide onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Title<input className="field" maxLength={300} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label>Detail<textarea className="field" rows={4} maxLength={8000} value={draft.detail} onChange={(e) => set({ detail: e.target.value })} /></label>
        <div className="pair">
          <label>Status
            <select className="field" value={draft.status} onChange={(e) => set({ status: e.target.value as CardStatus })}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_NAME[s]}</option>)}
            </select>
          </label>
          <label>Assigned to
            <select className="field" value={draft.assigneeId ?? ""} onChange={(e) => set({ assigneeId: e.target.value || null })}>
              <option value="">No one yet</option>
              {team.members.filter((m) => crew.members.includes(m) || m.id === card.assigneeId).map((m) => <option key={m.id} value={m.id}>{m.name}{m.kind === "human" ? " (human)" : ""}{m.enabled ? "" : " (off)"}</option>)}
            </select>
          </label>
        </div>
        <ProjectPick team={team} value={draft.projectId} onPick={(projectId) => setDraft(({ projectId: _old, ...rest }) => ({ ...rest, ...(projectId ? { projectId } : {}) }))} />
        {crew.id !== EVERYONE && <p>For the team {crew.name}.</p>}
        {card.status === "running" && card.runningOn && <p>Running on {card.runningOn}.</p>}
        {card.result && (
          <div className="stack">Result
            <div className="output">{card.result}</div>
            <button type="button" className="link" onClick={() => reportProblem(run?.id ?? `card-${card.id}`)}><Flag size={12} />Report a problem with this answer</button>
          </div>
        )}
        <div className="comments" aria-label="Comments">
          <b>Comments</b>
          {card.comments.length === 0 && <p>No comments yet.</p>}
          {card.comments.map((c, i) => (
            <p key={i} className="comment"><b>{nameOf(team, c.by) || "A removed member"}</b> <small>{clock(c.at)}</small><br />{c.text}</p>
          ))}
          <div className="secret">
            <input className="field" aria-label="Add a comment" placeholder="Add a comment" maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addComment(); } }} />
            <button type="button" className="btn" disabled={!comment.trim()} onClick={() => void addComment()}>Comment</button>
          </div>
        </div>
        <footer>
          <ConfirmButton label="Delete card" onConfirm={async () => { if (await attempt(window.workforce.edit({ type: "card.delete", id: card.id }), setError)) onClose(); }} />
          <span className="problem" role="status">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}
