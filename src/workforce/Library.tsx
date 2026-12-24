// Connectors (MCP servers the agents can use as tools) and Skills (reusable instructions).
import { Pencil } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { newConnector, newSkill } from "../../shared/workforce/team";
import type { Connector, Skill } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { Modal, SecretInput, Switch, Toggle, attempt } from "./ui";

const toolList = (names: string[]) => `Connected. ${names.length} ${names.length === 1 ? "tool" : "tools"}${names.length ? `: ${names.slice(0, 12).join(", ")}${names.length > 12 ? "…" : ""}` : ""}`;

export function Connectors({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [editing, setEditing] = useState<{ connector: Connector; isNew: boolean } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const test = async (c: Connector) => {
    setNotes((n) => ({ ...n, [c.id]: "Connecting…" }));
    const tools = await attempt(window.workforce.testConnector({ id: c.id, url: c.url }), (e) => e && setNotes((n) => ({ ...n, [c.id]: e })));
    if (tools) setNotes((n) => ({ ...n, [c.id]: toolList(tools) }));
  };
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Remote MCP servers (Streamable HTTP) your agents can use as tools. Switch them on per agent in the member editor.</p>
        <button className="btn" onClick={() => setEditing({ connector: newConnector(), isNew: true })}>Add connector</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {team.connectors.length === 0 ? <p className="empty">No connectors yet. Try DeepWiki: https://mcp.deepwiki.com/mcp (no token needed).</p> : (
        <ul className="rows" aria-label="Connectors">
          {team.connectors.map((c) => (
            <li key={c.id} className={`row member${c.enabled ? "" : " off"}`} data-connector={c.name}>
              <button type="button" className="body" onClick={() => setEditing({ connector: c, isNew: false })}>
                <span className="title">{c.name}{state.secrets.includes(`connector:${c.id}`) && <span className="tag">Token set</span>}</span>
                <span className="meta"><span className="clip">{c.url}</span></span>
                {notes[c.id] && <span className="meta" role="status"><span className="clip">{notes[c.id]}</span></span>}
              </button>
              <Switch label={`${c.name} enabled`} checked={c.enabled} onChange={(enabled) => void attempt(window.workforce.edit({ type: "connector.save", connector: { ...c, enabled } }), setError)} />
              <button type="button" className="btn" onClick={() => void test(c)}>Test</button>
              <button type="button" className="icon" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => setEditing({ connector: c, isNew: false })}><Pencil size={15} /></button>
              <ConfirmButton label="Delete" onConfirm={() => void attempt(window.workforce.edit({ type: "connector.delete", id: c.id }), setError)} />
            </li>
          ))}
        </ul>
      )}
      {editing && <ConnectorEditor key={editing.connector.id} {...editing} isSet={state.secrets.includes(`connector:${editing.connector.id}`)} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ConnectorEditor({ connector, isNew, isSet, onClose }: { connector: Connector; isNew: boolean; isSet: boolean; onClose(): void }) {
  const [draft, setDraft] = useState(connector);
  const [token, setToken] = useState("");
  const [removed, setRemoved] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const set = (patch: Partial<Connector>) => setDraft({ ...draft, ...patch });
  const test = async () => {
    setNote("Connecting…");
    const tools = await attempt(window.workforce.testConnector({ id: draft.id, url: draft.url, token: token || undefined }), setNote);
    if (tools) setNote(toolList(tools));
  };
  const save = async () => {
    if (!(await attempt(window.workforce.edit({ type: "connector.save", connector: draft }), setError))) return;
    if (token.trim() || removed) {
      if (!(await attempt(window.workforce.setSecret(`connector:${draft.id}`, token.trim()), setError))) return;
    }
    onClose();
  };
  return (
    <Modal title={isNew ? "New connector" : `Edit ${connector.name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Name<input className="field" autoFocus maxLength={80} placeholder="e.g. DeepWiki" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Server URL<input className="field" type="url" spellCheck={false} placeholder="https://mcp.example.com/mcp" value={draft.url} onChange={(e) => set({ url: e.target.value.trim() })} /></label>
        <SecretInput label="Bearer token (optional)" isSet={isSet && !removed} value={token} onChange={setToken} onRemove={() => setRemoved(true)} />
        <Toggle label="Enabled" checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
        <div className="buttons"><button type="button" className="btn" disabled={!draft.url} onClick={() => void test()}>Test</button></div>
        {note && <p role="status" data-test-result>{note}</p>}
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}

export function Skills({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [editing, setEditing] = useState<{ skill: Skill; isNew: boolean } | null>(null);
  const [error, setError] = useState("");
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>A skill is a set of instructions you write once and give to any agent. It is added to that agent's instructions.</p>
        <button className="btn" onClick={() => setEditing({ skill: newSkill(), isNew: true })}>Add skill</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {team.skills.length === 0 ? <p className="empty">No skills yet. A good first one is your house style for writing.</p> : (
        <ul className="rows" aria-label="Skills">
          {team.skills.map((s) => {
            const users = team.members.filter((m) => m.skillIds.includes(s.id)).length;
            return (
              <li key={s.id} className="row member" data-skill={s.name}>
                <button type="button" className="body" onClick={() => setEditing({ skill: s, isNew: false })}>
                  <span className="title">{s.name}</span>
                  <span className="meta"><span className="clip">{s.description || "No description"}</span><span>{users === 1 ? "1 agent" : `${users} agents`}</span></span>
                </button>
                <button type="button" className="icon" aria-label={`Edit ${s.name}`} title="Edit" onClick={() => setEditing({ skill: s, isNew: false })}><Pencil size={15} /></button>
                <ConfirmButton label="Delete" onConfirm={() => void attempt(window.workforce.edit({ type: "skill.delete", id: s.id }), setError)} />
              </li>
            );
          })}
        </ul>
      )}
      {editing && <SkillEditor key={editing.skill.id} {...editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SkillEditor({ skill, isNew, onClose }: { skill: Skill; isNew: boolean; onClose(): void }) {
  const [draft, setDraft] = useState(skill);
  const [error, setError] = useState("");
  const set = (patch: Partial<Skill>) => setDraft({ ...draft, ...patch });
  return (
    <Modal title={isNew ? "New skill" : `Edit ${skill.name}`} wide onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await attempt(window.workforce.edit({ type: "skill.save", skill: draft }), setError)) onClose(); }}>
        <label>Name<input className="field" autoFocus maxLength={80} placeholder="e.g. House style" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Description<input className="field" maxLength={200} placeholder="One line" value={draft.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label>Instructions<textarea className="field" rows={9} maxLength={20000} placeholder="Markdown is fine." value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} /></label>
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}
