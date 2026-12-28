// The Memory page, under Company (spec section 20): what the agents remember, in four levels side by side.
// The company's is the handbook, then each project's, each team's and each agent's own.
import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ceoOf, instructionsOf, memoryOf, newProject, notesOf } from "../../shared/workforce/team";
import { EVERYONE, allCrews } from "../../shared/workforce/teams";
import { PROJECT_ABOUT_MAX, type Keeper, type Project, type Team } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { Memory } from "./Memory";
import { attempt, useShell } from "./ui";

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "2 instructions, 5 notes", or "Nothing saved yet". */
function counts(team: Team, keeper: Keeper): string {
  const memory = memoryOf(team, keeper) ?? [], told = memory.filter((n) => n.kind === "instruction").length;
  return memory.length === 0 ? "Nothing saved yet" : `${many(told, "instruction")}, ${many(memory.length - told, "note")}`;
}

function Level({ id, title, about, children }: { id: string; title: string; about: string; children: ReactNode }) {
  return (
    <section className="card level" data-level={id} aria-label={title}>
      <h2>{title}</h2>
      <p>{about}</p>
      {children}
    </section>
  );
}

function ProjectRow({ project, team }: { project: Project; team: Team }) {
  const [draft, setDraft] = useState({ name: project.name, about: project.about ?? "" });
  const [error, setError] = useState("");
  const save = () => {
    if (draft.name === project.name && draft.about === (project.about ?? "")) return;
    void attempt(window.workforce.edit({ type: "project.save", project: { id: project.id, ...draft } }), setError);
  };
  return (
    <details className="sub" data-project={project.name}>
      <summary><b className="clip">{project.name}</b>{project.archived && <span className="tag">Archived</span>} <small>{counts(team, { project: project.id })}</small></summary>
      <label>Name<input className="field" aria-label="Project name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onBlur={save} /></label>
      <label>About<textarea className="field" aria-label="About the project" rows={3} maxLength={PROJECT_ABOUT_MAX} placeholder="What the project is for. Agents read this in every task of the project."
        value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} onBlur={save} /></label>
      <Memory team={team} keeper={{ project: project.id }} of="project" />
      <div className="buttons">
        <button type="button" className="btn" title={project.archived ? "Open it for new work again" : "Keep it and its memory, and take it off the Project menus"}
          onClick={() => void attempt(window.workforce.edit({ type: "project.archive", id: project.id, archived: !project.archived }), setError)}>
          {project.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}{project.archived ? "Open again" : "Archive"}
        </button>
        <ConfirmButton label="Delete project" onConfirm={() => void attempt(window.workforce.edit({ type: "project.delete", id: project.id }), setError)} />
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
    </details>
  );
}

export function MemoryPage({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const ceo = ceoOf(team);
  const projects = team.projects ?? [];
  const crews = allCrews(team).filter((c) => c.id !== EVERYONE);
  const agents = team.members.filter((m) => m.kind === "agent");
  const add = async () => {
    if (await attempt(window.workforce.edit({ type: "project.save", project: { ...newProject(), name } }), setError)) setName("");
  };
  return (
    <div className="wf" data-memory-page>
      <div className="wf-bar"><p>What your agents remember, in four levels. An agent reads the instructions of every level that fits its task, and the newest notes. It opens the rest when it needs them.</p></div>
      <div className="levels">
        <Level id="company" title="Company" about="The handbook. It holds for every agent, in every task.">
          {ceo ? <Memory team={team} keeper={ceo.id} of="handbook" /> : <p className="hint">The handbook belongs to the CEO. Put a person at the top of the org chart to start it.</p>}
        </Level>
        <Level id="project" title="Projects" about="A piece of work with its own rules and facts. Pick the project when you give a task, and the agents on it read them.">
          <span className="secret">
            <input className="field" aria-label="New project" placeholder="New project, e.g. Product launch" maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
            <button type="button" className="btn" disabled={!name.trim()} onClick={() => void add()}>Add project</button>
          </span>
          {error && <p className="run-error" role="alert">{error}</p>}
          {projects.map((p) => <ProjectRow key={p.id} project={p} team={team} />)}
          {projects.length === 0 && <p className="hint">No projects yet.</p>}
        </Level>
        <Level id="team" title="Teams" about="How one team works, and what it knows. Read in the tasks of that team, and by its agents in tasks of the whole company.">
          {crews.map((c) => (
            <details key={c.id} className="sub" data-team-memory={c.name}>
              <summary><b className="clip">{c.name}</b> <small>{counts(team, { team: c.id })}</small></summary>
              <Memory team={team} keeper={{ team: c.id }} of="team" />
            </details>
          ))}
          {crews.length === 0 && <p className="hint">No teams yet. A department in the org chart is a team, and you can make your own on the Teams page.</p>}
        </Level>
        <Level id="agent" title="Agents" about="What one agent keeps for itself. It is in the agent's own editor, with the skills it learned.">
          {agents.length > 0 && (
            <ul className="memory">
              {agents.map((m) => (
                <li key={m.id} data-agent-memory={m.name}>
                  <span>{m.name}<small>{instructionsOf(m).length + notesOf(m).length === 0 ? "Nothing saved yet" : `${many(instructionsOf(m).length, "instruction")}, ${many(notesOf(m).length, "note")}`}</small></span>
                  <button type="button" className="btn slim" aria-label={`Open the memory of ${m.name}`} onClick={() => shell.editMember(m)}><Pencil size={13} />Open</button>
                </li>
              ))}
            </ul>
          )}
          {agents.length === 0 && <p className="hint">No agents yet.</p>}
        </Level>
      </div>
    </div>
  );
}
