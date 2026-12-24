// Org chart: the tree by manager. Drag a member onto another to change who it reports to.
import { Bot, User } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { Member } from "../../shared/workforce/types";
import { modelLabel } from "./Team";
import { attempt, isCoordinator, useShell } from "./ui";

export function OrgChart({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  const [error, setError] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const ids = new Set(team.members.map((m) => m.id));
  const roots = team.members.filter((m) => !m.managerId || !ids.has(m.managerId));
  const setManager = (id: string, managerId: string | null) => {
    setOver(null);
    setDragging(null);
    const m = team.members.find((x) => x.id === id);
    if (!m || id === managerId || m.managerId === managerId) return;
    void attempt(window.workforce.edit({ type: "member.manager", id, managerId }), setError);
  };
  const drop = (managerId: string | null) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; setOver(managerId ?? "top"); },
    onDragLeave: () => setOver(null),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setManager(e.dataTransfer.getData("text/plain"), managerId); },
  });

  const node = (m: Member) => {
    const reports = team.members.filter((x) => x.managerId === m.id);
    return (
      <li key={m.id}>
        <button type="button" draggable data-node={m.name}
          className={`node ${m.kind}${m.enabled ? "" : " off"}${over === m.id ? " over" : ""}`}
          onDragStart={(e) => { e.dataTransfer.setData("text/plain", m.id); e.dataTransfer.effectAllowed = "move"; setDragging(m.id); setError(""); }}
          onDragEnd={() => { setDragging(null); setOver(null); }}
          {...drop(m.id)} onClick={() => shell.editMember(m)}>
          <span className="node-name">{m.kind === "agent" ? <Bot size={14} /> : <User size={14} />}{m.name}</span>
          <span className="node-role">{m.role || "No role"}</span>
          <span className="node-kind">{m.kind === "agent" ? modelLabel(m) : "Human"}{isCoordinator(team, m) ? " · Coordinator" : ""}{m.enabled ? "" : " · Off"}</span>
        </button>
        {reports.length > 0 && <ul>{reports.map(node)}</ul>}
      </li>
    );
  };

  if (!team.members.length) {
    return <div className="wf"><p className="empty">No members yet. Create a starter team on the Work screen, or add members on the Team screen.</p></div>;
  }
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Drag a member onto another to change who it reports to, or click a member to edit it.</p>
        {dragging && <div className={`top-drop${over === "top" ? " over" : ""}`} {...drop(null)}>Drop here for the top of the chart</div>}
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      <div className="tree" aria-label="Org chart"><ul>{roots.map(node)}</ul></div>
    </div>
  );
}
