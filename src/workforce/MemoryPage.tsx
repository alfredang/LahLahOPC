// The Company Memory page (spec sections 20 and 56): the rules, then what the agents remember in four levels, laid out
// as in TIA LahLah OPC. The company's is shared by all; each project, team and agent opens in place.
import { Pencil } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ceoOf, memoryOf } from "../../shared/workforce/team";
import { EVERYONE, allCrews } from "../../shared/workforce/teams";
import { Memory } from "./Memory";
import { AgentMemoryRules, MemoryRules, entries } from "./MemoryRules";
import { MemoryTidy } from "./MemoryTidy";
import { AddProject, ProjectRow } from "./Projects";
import { useShell } from "./ui";

function Level({ id, title, count, about, children }: { id: string; title: string; count?: number; about: string; children: ReactNode }) {
  return (
    <section className="level" data-level={id} aria-label={title}>
      <h2>{title}{count !== undefined && <span className="count">{count}</span>}</h2>
      <div className="card">{children}</div>
      <p className="level-about">{about}</p>
    </section>
  );
}
const size = (n: number) => (n ? entries(n) : "Empty");

export function MemoryPage({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  const ceo = ceoOf(team);
  const projects = team.projects ?? [];
  const crews = allCrews(team).filter((c) => c.id !== EVERYONE);
  const agents = team.members.filter((m) => m.kind === "agent");
  const sum = (lists: ({ length: number } | null | undefined)[]) => lists.reduce((n, l) => n + (l?.length ?? 0), 0);
  return (
    <div className="wf" data-memory-page>
      <p className="lede">What your agents keep from one task to the next. They follow every instruction, see the newest facts, preferences and commitments, and open the rest when a task needs it.</p>
      <div className="levels">
        <Level id="rules" title="Memory rules" about="An agent can have a time and rules of its own: open the agent below.">
          <MemoryRules team={team} />
          <MemoryTidy state={state} />
        </Level>
        <Level id="company" title="Company" count={sum([ceo?.memory])} about="Every agent reads this before every task.">
          {ceo ? <Memory team={team} keeper={ceo.id} of="handbook" /> : <p className="hint">The handbook belongs to the CEO. Put a person at the top of the org chart to start it.</p>}
        </Level>
        <Level id="project" title="Projects" count={sum(projects.map((p) => p.memory))} about="Read by whoever works on a task of that project, in any team.">
          <AddProject />
          {projects.map((p) => <ProjectRow key={p.id} project={p} team={team} />)}
          {projects.length === 0 && <p className="hint">No projects yet.</p>}
        </Level>
        <Level id="team" title="Teams" count={sum(crews.map((c) => memoryOf(team, { team: c.id })))} about="Read by the members of that team: in the team's tasks, and in their other work when it is their department.">
          {crews.map((c) => (
            <details key={c.id} className="sub" data-team-memory={c.name}>
              <summary><b className="clip">{c.name}</b> <small>{size(sum([memoryOf(team, { team: c.id })]))}</small></summary>
              <Memory team={team} keeper={{ team: c.id }} of="team" />
            </details>
          ))}
          {crews.length === 0 && <p className="hint">No teams yet. A department in the org chart is a team, and you can make your own on the Teams page.</p>}
        </Level>
        <Level id="agent" title="Agents" count={sum(agents.map((m) => m.memory))} about="What one agent was told and learnt about its own job. Its learned skills are in its own editor.">
          {agents.map((m) => (
            <details key={m.id} className="sub" data-agent-memory={m.name}>
              <summary><b className="clip">{m.name}</b>{m.role && <span className="clip role">{m.role}</span>} <small>{size(sum([m.memory]))}</small></summary>
              <Memory team={team} keeper={m.id} />
              <AgentMemoryRules team={team} member={m} />
              <div className="buttons"><button type="button" className="btn" aria-label={`Open the editor of ${m.name}`} onClick={() => shell.editMember(m)}><Pencil size={13} />Edit agent</button></div>
            </details>
          ))}
          {agents.length === 0 && <p className="hint">No agents yet.</p>}
        </Level>
      </div>
    </div>
  );
}
