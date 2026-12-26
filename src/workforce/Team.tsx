// Team: every member, agents first, with the switches and actions that do not need the editor.
import { Bot, Copy, Pencil, User } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { providerInfo } from "../../shared/workforce/providers";
import { duplicateMember, newMember } from "../../shared/workforce/team";
import { ROLE_TEMPLATES } from "../../shared/workforce/templates";
import { modelName, newAgentModel, type Member } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { StartTeam, Switch, attempt, isCoordinator, nameOf, useShell } from "./ui";

export const modelLabel = (m: Member) => `${providerInfo(m.model.provider)?.label ?? m.model.provider} · ${m.model.model ? modelName(m.model.provider, m.model.model) : "no model chosen"}`;

export function Team({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  // A new member's draft starts on this PC's default model (Kind can still be switched in the editor).
  const draft = (kind: Member["kind"]) => shell.editMember(newMember(kind, { model: newAgentModel(state.device.defaultModel) }), true);
  const [error, setError] = useState("");
  const edit = (op: Parameters<typeof window.workforce.edit>[0]) => void attempt(window.workforce.edit(op), setError);
  const group = (kind: Member["kind"], title: string) => {
    const members = team.members.filter((m) => m.kind === kind);
    if (!members.length) return null;
    return (
      <>
        <h2>{title}</h2>
        <ul className="rows members" aria-label={title}>
          {members.map((m) => (
            <li key={m.id} className={`row member${m.enabled ? "" : " off"}`} data-member={m.name}>
              <span className="avatar">{kind === "agent" ? <Bot size={16} /> : <User size={16} />}</span>
              <button type="button" className="body" onClick={() => shell.editMember(m)}>
                <span className="title">{m.name}{isCoordinator(team, m) && <span className="tag">Coordinator</span>}</span>
                <span className="meta">
                  <span>{m.role || "No role"}</span>
                  {kind === "agent" && <span className="clip">{modelLabel(m)}</span>}
                  <span className="clip">{m.managerId ? `Reports to ${nameOf(team, m.managerId)}` : "Top of the chart"}</span>
                </span>
              </button>
              <Switch label={`${m.name} enabled`} checked={m.enabled} onChange={(enabled) => edit({ type: "member.save", member: { ...m, enabled } })} />
              <button type="button" className="icon" aria-label={`Edit ${m.name}`} title="Edit" onClick={() => shell.editMember(m)}><Pencil size={15} /></button>
              <button type="button" className="icon" aria-label={`Duplicate ${m.name}`} title="Duplicate" onClick={() => edit({ type: "member.save", member: duplicateMember(m) })}><Copy size={15} /></button>
              <ConfirmButton label="Delete" onConfirm={() => edit({ type: "member.delete", id: m.id })} />
            </li>
          ))}
        </ul>
      </>
    );
  };

  return (
    <div className="wf">
      <div className="wf-bar">
        <p>{team.members.length ? "People and AI agents on your team. Switch a member off to pause it without losing its setup." : "No members yet."}</p>
        {team.members.length === 0 && <StartTeam onError={setError} />}
        <select className="field pick" aria-label="Add from a template" value="" title="Add an agent with its role, soul and instructions filled in"
          onChange={(e) => { if (e.target.value) edit({ type: "member.template", template: e.target.value }); }}>
          <option value="">Add from a template…</option>
          {ROLE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.title} ({t.name})</option>)}
        </select>
        <button className="btn" onClick={() => draft("agent")}>Add agent</button>
        <button className="btn" onClick={() => draft("human")}>Add human</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {group("agent", "Agents")}
      {group("human", "Humans")}
    </div>
  );
}
