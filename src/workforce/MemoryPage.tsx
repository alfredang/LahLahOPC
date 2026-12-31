// The Memory page, under Company (spec section 20): what the agents remember, in four levels side by side.
// The company's is the handbook, then each project's, each team's and each agent's own.
import { Pencil } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ceoOf, instructionsOf, notesOf } from "../../shared/workforce/team";
import { EVERYONE, allCrews } from "../../shared/workforce/teams";
import { Memory } from "./Memory";
import { AddProject, ProjectRow, counts, many } from "./Projects";
import { useShell } from "./ui";

function Level({ id, title, count, about, children }: { id: string; title: string; count: number; about: string; children: ReactNode }) {
  return (
    <section className="level" data-level={id} aria-label={title}>
      <h2>{title}<span className="count">{count}</span></h2>
      <div className="card">{children}</div>
      <p className="level-about">{about}</p>
    </section>
  );
}

export function MemoryPage({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  const ceo = ceoOf(team);
  const projects = team.projects ?? [];
  const crews = allCrews(team).filter((c) => c.id !== EVERYONE);
  const agents = team.members.filter((m) => m.kind === "agent");
  return (
    <div className="wf" data-memory-page>
      <p className="lede">What your agents keep from one task to the next, in four levels. They follow every instruction, see the newest facts, preferences and commitments, and open the rest when a task needs it.</p>
      <div className="levels">
        <Level id="company" title="Company" count={ceo ? (ceo.memory ?? []).length : 0} about="The handbook. It holds for every agent, in every task.">
          {ceo ? <Memory team={team} keeper={ceo.id} of="handbook" /> : <p className="hint">The handbook belongs to the CEO. Put a person at the top of the org chart to start it.</p>}
        </Level>
        <Level id="project" title="Projects" count={projects.length} about="A piece of work with its own rules and facts. Pick the project when you give a task, and the agents on it read them.">
          <AddProject />
          {projects.map((p) => <ProjectRow key={p.id} project={p} team={team} />)}
          {projects.length === 0 && <p className="hint">No projects yet.</p>}
        </Level>
        <Level id="team" title="Teams" count={crews.length} about="How one team works, and what it knows. Read in the tasks of that team, and by its agents in tasks of the whole company.">
          {crews.map((c) => (
            <details key={c.id} className="sub" data-team-memory={c.name}>
              <summary><b className="clip">{c.name}</b> <small>{counts(team, { team: c.id })}</small></summary>
              <Memory team={team} keeper={{ team: c.id }} of="team" />
            </details>
          ))}
          {crews.length === 0 && <p className="hint">No teams yet. A department in the org chart is a team, and you can make your own on the Teams page.</p>}
        </Level>
        <Level id="agent" title="Agents" count={agents.length} about="What one agent keeps for itself. It is in the agent's own editor, with the skills it learned.">
          {agents.length > 0 && (
            <ul className="memory">
              {agents.map((m) => (
                <li key={m.id} data-agent-memory={m.name}>
                  <span>{m.name}<small>{instructionsOf(m).length + notesOf(m).length === 0 ? "Nothing saved yet" : `${many(instructionsOf(m).length, "instruction")}, ${many(notesOf(m).length, "note")}`}</small></span>
                  <button type="button" className="btn slim" aria-label={`Open the memory of ${m.name}`} onClick={() => shell.editMember(m, false, "think")}><Pencil size={13} />Open</button>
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
