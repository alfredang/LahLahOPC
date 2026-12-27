// Connectors (MCP servers the agents can use as tools) and Skills (reusable instructions).
import { Pencil } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { newConnector, newSkill } from "../../shared/workforce/team";
import type { Connector, Skill } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { Modal, SecretInput, Switch, Toggle, attempt } from "./ui";

const toolList = (names: string[]) => `Connected. ${names.length} ${names.length === 1 ? "tool" : "tools"}${names.length ? `: ${names.slice(0, 12).join(", ")}${names.length > 12 ? "…" : ""}` : ""}`;
/** What the last test or sign-in of a connector said. */
interface Note { text: string; state?: "sign-in" | "waiting" }
type Target = Pick<Connector, "id" | "url">;
interface Actions { test(c: Target, token?: string): Promise<void>; signIn(c: Target): Promise<void>; signOut(c: Target): void }

export function Connectors({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [editing, setEditing] = useState<{ connector: Connector; isNew: boolean } | null>(null);
  const [notes, setNotes] = useState<Record<string, Note | undefined>>({});
  const [error, setError] = useState("");
  const note = (id: string, n?: Note) => setNotes((all) => ({ ...all, [id]: n }));
  const actions: Actions = {
    async test({ id, url }, token) {
      note(id, { text: "Connecting…" });
      const r = await attempt(window.workforce.testConnector({ id, url, token }), (e) => e && note(id, { text: e }));
      if (r) note(id, "signIn" in r ? { text: r.signIn, state: "sign-in" } : { text: toolList(r.tools) });
    },
    async signIn(c) {
      note(c.id, { text: "Waiting for your browser…", state: "waiting" });
      if (await attempt(window.workforce.signIn(c.id), (e) => e && note(c.id, { text: e, state: "sign-in" }))) await actions.test(c);
    },
    signOut(c) {
      note(c.id);
      void attempt(window.workforce.signOut(c.id), setError);
    },
  };
  const open = (connector: Connector, isNew: boolean) => {
    if (notes[connector.id]?.state !== "waiting") note(connector.id);
    setEditing({ connector, isNew });
  };
  const add = (patch: Partial<Connector> = {}) => open({ ...newConnector(), ...patch }, true);
  const has = (kind: "connector" | "signin", id: string) => state.secrets.includes(`${kind}:${id}`);
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Remote MCP servers (Streamable HTTP) your agents can use as tools. Switch them on per agent in the member editor.</p>
        <button className="btn" onClick={() => add()}>Add connector</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {team.connectors.length === 0 ? (
        <div className="empty" data-no-connectors>
          <p>No connectors yet. Add the address of an MCP server, or try DeepWiki: it answers questions about public GitHub projects and needs no sign-in.</p>
          <div className="buttons">
            <button className="btn primary" onClick={() => add()}>Add connector</button>
            <button className="btn" onClick={() => add({ name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp" })}>Add DeepWiki</button>
          </div>
        </div>
      ) : (
        <ul className="rows" aria-label="Connectors">
          {team.connectors.map((c) => (
            <li key={c.id} className={`row member${c.enabled ? "" : " off"}`} data-connector={c.name}>
              <button type="button" className="body" onClick={() => open(c, false)}>
                <span className="title">{c.name}{has("connector", c.id) && <span className="tag">Token set</span>}{has("signin", c.id) && <span className="tag good">Signed in</span>}</span>
                <span className="meta"><span className="clip">{c.url}</span></span>
                {notes[c.id] && <span className="meta" role="status"><span className="wrap">{notes[c.id]!.text}</span></span>}
              </button>
              <Switch label={`${c.name} enabled`} checked={c.enabled} onChange={(enabled) => void attempt(window.workforce.edit({ type: "connector.save", connector: { ...c, enabled } }), setError)} />
              <ConnectButtons note={notes[c.id]} signedIn={has("signin", c.id)} onTest={() => void actions.test(c)} onSignIn={() => void actions.signIn(c)} onSignOut={() => actions.signOut(c)} />
              <button type="button" className="icon" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => open(c, false)}><Pencil size={15} /></button>
              <ConfirmButton label="Delete" onConfirm={() => void attempt(window.workforce.edit({ type: "connector.delete", id: c.id }), setError)} />
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ConnectorEditor key={editing.connector.id} {...editing} saved={team.connectors.find((c) => c.id === editing.connector.id)} hasToken={has("connector", editing.connector.id)}
          signedIn={has("signin", editing.connector.id)} note={notes[editing.connector.id]} clearNote={() => note(editing.connector.id)} actions={actions} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

/** Test, and what a service with a sign-in needs around it. */
function ConnectButtons({ note, signedIn, disabled, onTest, onSignIn, onSignOut }: { note?: Note; signedIn: boolean; disabled?: boolean; onTest(): void; onSignIn(): void; onSignOut(): void }) {
  if (note?.state === "waiting") return <button type="button" className="btn" onClick={() => void window.workforce.cancelSignIn()}>Cancel sign-in</button>;
  return (
    <>
      {note?.state === "sign-in" && <button type="button" className="btn primary" onClick={onSignIn}>Sign in</button>}
      <button type="button" className="btn" disabled={disabled} onClick={onTest}>Test</button>
      {signedIn && !note?.state && <button type="button" className="btn" onClick={onSignOut}>Sign out</button>}
    </>
  );
}

function ConnectorEditor({ connector, isNew, saved, hasToken, signedIn, note, clearNote, actions, onClose }: {
  connector: Connector; isNew: boolean; saved?: Connector; hasToken: boolean; signedIn: boolean; note?: Note; clearNote(): void; actions: Actions; onClose(): void;
}) {
  const [draft, setDraft] = useState(connector);
  const [token, setToken] = useState("");
  const [removed, setRemoved] = useState(false);
  const [kept, setKept] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Connector>) => setDraft({ ...draft, ...patch });
  const waiting = note?.state === "waiting";
  // A sign-in belongs to one address, so it does not count for an address just typed.
  const here = signedIn && saved?.url === draft.url;
  const store = () => attempt(window.workforce.edit({ type: "connector.save", connector: draft }), setError);
  const signIn = async () => {
    // A sign-in is kept with a saved connector.
    if (!(await store())) return;
    setKept(true);
    setToken("");
    void actions.signIn(draft);
  };
  const save = async () => {
    if (!(await store())) return;
    if (token.trim() || removed) {
      if (!(await attempt(window.workforce.setSecret(`connector:${draft.id}`, token.trim()), setError))) return;
    }
    onClose();
  };
  const cancel = () => {
    if (!kept) clearNote();
    onClose();
  };
  return (
    <Modal title={isNew ? "New connector" : `Edit ${connector.name}`} onClose={cancel}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Name<input className="field" autoFocus maxLength={80} placeholder="e.g. DeepWiki" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Server URL<input className="field" type="url" spellCheck={false} placeholder="https://mcp.example.com/mcp" disabled={waiting} value={draft.url} onChange={(e) => { clearNote(); set({ url: e.target.value.trim() }); }} /></label>
        <SecretInput label="Bearer token (optional)" isSet={hasToken && !removed} value={token} onChange={setToken} onRemove={() => setRemoved(true)} />
        <Toggle label="Enabled" checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
        <div className="buttons">
          <ConnectButtons note={note} signedIn={here} disabled={!draft.url} onTest={() => void actions.test(draft, token || undefined)} onSignIn={() => void signIn()} onSignOut={() => actions.signOut(draft)} />
          {here && <span className="tag good">Signed in</span>}
        </div>
        {note && <p role="status" data-test-result>{note.text}</p>}
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={cancel}>{kept ? "Close" : "Cancel"}</button>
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
