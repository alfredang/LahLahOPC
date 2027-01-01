// Projects, under Work (spec sections 20 and 24): each project with the goal it serves, what it is about, its memory
// and its tasks, newest first. The same row, without the tasks, is the project level of the Memory page.
import { Archive, ArchiveRestore, FolderKanban, Plus } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { allTasks } from "../../shared/workforce/log";
import { EXEC_STATUS, execStatus } from "../../shared/workforce/steps";
import { assigneeName, assigneeValue, projectAssignee } from "../../shared/workforce/project";
import { memoryOf, newProject } from "../../shared/workforce/team";
import { EVERYONE, allCrews } from "../../shared/workforce/teams";
import { PROJECT_ABOUT_MAX, type Card, type Keeper, type Project, type Run, type Team } from "../../shared/workforce/types";
import { STATUS_NAME } from "./Board";
import { ConfirmButton } from "./ConfirmButton";
import { Memory } from "./Memory";
import { topRuns } from "./Runs";
import { LAYOUTS, Seg, assignee, attempt, clock, draftTask, nameOf, useLayout, useShell } from "./ui";

export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "2 instructions, 5 notes", or "Nothing saved yet". */
export function counts(team: Team, keeper: Keeper): string {
  const memory = memoryOf(team, keeper) ?? [], told = memory.filter((n) => n.kind === "instruction").length;
  return memory.length === 0 ? "Nothing saved yet" : `${many(told, "instruction")}, ${many(memory.length - told, "note")}`;
}

type Work = { id: string; at: string; title: string; who: string; state: string; bad: boolean; run?: Run; card?: Card };
const firstWords = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 70 ? `${t.slice(0, 70).trimEnd()}…` : t; };
/** The tasks and cards of a project, newest first. A card that an agent has run is told by its run. */
export function projectWork(state: WorkforceState, projectId: string): Work[] {
  const { team } = state;
  const runs: Work[] = topRuns(allTasks(team, state.runs)).filter((r) => r.projectId === projectId)
    .map((r) => ({ id: r.id, at: r.startedAt, title: firstWords(r.input), who: nameOf(team, r.memberId), state: EXEC_STATUS[execStatus(r)], bad: r.status === "failed", run: r }));
  const cards: Work[] = team.cards.filter((c) => c.projectId === projectId)
    .map((c) => ({ id: `card:${c.id}`, at: c.createdAt, title: firstWords(c.title), who: nameOf(team, c.assigneeId), state: `On the board: ${STATUS_NAME[c.status]}`, bad: c.status === "blocked", card: c }));
  return [...runs, ...cards].sort((a, b) => b.at.localeCompare(a.at));
}

/** One project. `state` adds its tasks and "New task": the Projects page has them, the Memory page does not. */
export function ProjectRow({ project, team, state, open = false }: { project: Project; team: Team; state?: WorkforceState; open?: boolean }) {
  const shell = useShell();
  const [draft, setDraft] = useState({ name: project.name, about: project.about ?? "" });
  const [error, setError] = useState("");
  const save = (goal?: string) => {
    if (goal === undefined && draft.name === project.name && draft.about === (project.about ?? "")) return;
    void attempt(window.workforce.edit({ type: "project.save", project: { id: project.id, ...draft, ...(goal === undefined ? {} : { goal }) } }), setError);
  };
  const goals = team.goals ?? [];
  const work = state ? projectWork(state, project.id) : [];
  const assigned = projectAssignee(team, project);
  const assign = (value: string) => {
    const to = value ? assignee(value) : null;
    void attempt(window.workforce.edit({ type: "project.assign", id: project.id, ...(to && "teamId" in to ? { teamId: to.teamId } : to ? { memberId: to.to } : {}) }), setError);
  };
  return (
    <details className="sub" data-project={project.name} open={open || undefined}>
      <summary><b className="clip">{project.name}</b>{project.archived && <span className="tag">Archived</span>}{project.goal && <span className="tag good clip" data-project-goal>{project.goal}</span>}{state && <span className="tag" data-project-assignee>{assigneeName(assigned)}</span>} <small>{state ? `${many(work.length, "task")} · ` : ""}{state ? counts(team, { project: project.id }) : project.memory?.length ? many(project.memory.length, "entry").replace("entrys", "entries") : "Empty"}</small></summary>
      <label>Name<input className="field" aria-label="Project name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onBlur={() => save()} /></label>
      {(goals.length > 0 || project.goal) && (
        <label>Goal it serves
          <select className="field" aria-label="Goal" value={project.goal ?? ""} onChange={(e) => save(e.target.value)}>
            <option value="">No goal</option>
            {project.goal && !goals.some((g) => g.name === project.goal) && <option value={project.goal}>{project.goal}</option>}
            {goals.map((g) => <option key={g.id} value={g.name}>{g.name}{g.achieved ? " (reached)" : ""}</option>)}
          </select>
        </label>
      )}
      {state && (
        <label>Assigned to
          <select className="field" aria-label="Assigned to" value={assigneeValue(assigned)} onChange={(e) => assign(e.target.value)}>
            <option value="">No one: any team or agent can take its tasks</option>
            <optgroup label="Teams">{allCrews(team).filter((c) => c.id !== EVERYONE).map((c) => <option key={c.id} value={`team:${c.id}`}>{c.name}</option>)}</optgroup>
            <optgroup label="Agents">{team.members.filter((m) => m.kind === "agent").map((m) => <option key={m.id} value={`member:${m.id}`}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}</optgroup>
            <optgroup label="People">{team.members.filter((m) => m.kind === "human").map((m) => <option key={m.id} value={`member:${m.id}`}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}</optgroup>
          </select>
        </label>
      )}
      {state && assigned.kind !== "none" && <p className="hint">Its tasks go to {assigned.kind === "team" ? `${assigned.crew.name} or one of its members: ${assigned.crew.members.map((m) => m.name).join(", ")}` : `${assigned.member.name} only`}.</p>}
      {goals.length === 0 && !project.goal && state && <p className="hint">Add a goal on the CEO Goals page, and a project can say which one it serves.</p>}
      <label>About<textarea className="field" aria-label="About the project" rows={3} maxLength={PROJECT_ABOUT_MAX} placeholder="What the project is for. Agents read this in every task of the project."
        value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} onBlur={() => save()} /></label>
      {state && (
        <section data-project-tasks>
          <h3>Tasks <span className="tag">{work.length}</span></h3>
          {work.length === 0 ? <p className="hint">No task yet.</p> : (
            <ul className="memory">
              {work.map((w) => (
                <li key={w.id} data-project-task={w.title}>
                  <button type="button" className="link" title={w.run ? "Show its steps" : "Show the board"} onClick={() => (w.run && !w.run.id.startsWith("card:") ? shell.go("tasks", "log", w.run.id) : shell.go("tasks", "board"))}>
                    <span>{w.title}<small>{w.who || "No one yet"} · {clock(w.at)}</small></span>
                  </button>
                  <span className={`tag${w.bad ? " bad" : ""}`} data-task-state>{w.state}</span>
                </li>
              ))}
            </ul>
          )}
          {!project.archived && <div className="buttons"><button type="button" className="btn" onClick={() => { draftTask({ projectId: project.id }); shell.go("tasks", "live"); }}><Plus size={13} />New task</button></div>}
        </section>
      )}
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

export function AddProject() {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const add = async () => {
    if (await attempt(window.workforce.edit({ type: "project.save", project: { ...newProject(), name } }), setError)) setName("");
  };
  return (
    <>
      <span className="secret">
        <input className="field" aria-label="New project" placeholder="New project, e.g. Product launch" maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        <button type="button" className="btn" disabled={!name.trim()} onClick={() => void add()}>Add project</button>
      </span>
      {error && <p className="run-error" role="alert">{error}</p>}
    </>
  );
}

export function Projects({ state }: { state: WorkforceState }) {
  const { team } = state;
  const shell = useShell();
  const projects = team.projects ?? [];
  const [layout, setLayout] = useLayout("projects.layout");
  const [open, setOpen] = useState("");
  const opened = projects.find((p) => p.id === open);
  return (
    <div className="settings wide" data-projects-page>
      <div className="card">
        <p>A project is a piece of work that serves one company goal. Pick it when you give a task, and the agents on it read what it is about and what it remembers.</p>
        <AddProject />
        <Seg label="Show as" value={layout} options={LAYOUTS} onPick={setLayout} />
        {layout === "list" ? projects.map((p) => <ProjectRow key={p.id} project={p} team={team} state={state} />) : (
          <>
            {projects.length > 0 && (
              <ul className="rows cards" aria-label="Projects">
                {projects.map((p) => {
                  const tasks = projectWork(state, p.id).length;
                  return (
                    <li key={p.id} className={`row member${p.id === open ? " picked" : ""}`} data-project-card={p.name}>
                      <div className="body">
                        <span className="title"><FolderKanban size={16} />{p.name}</span>
                        <span className="tags"><span className="tag">{assigneeName(projectAssignee(team, p))}</span><span className="tag">{many(tasks, "task")}</span>{p.archived && <span className="tag">Archived</span>}</span>
                        {p.goal && <span className="meta"><span className="clip">Goal: {p.goal}</span></span>}
                        {p.about && <span className="about">{p.about}</span>}
                      </div>
                      <button type="button" className="btn" aria-expanded={p.id === open} onClick={() => setOpen(p.id === open ? "" : p.id)}>{p.id === open ? "Hide details" : "Details"}</button>
                      {!p.archived && <button type="button" className="btn" aria-label={`New task in ${p.name}`} onClick={() => { draftTask({ projectId: p.id }); shell.go("tasks", "live"); }}><Plus size={13} />New task</button>}
                    </li>
                  );
                })}
              </ul>
            )}
            {opened && <ProjectRow key={opened.id} project={opened} team={team} state={state} open />}
          </>
        )}
        {projects.length === 0 && <p className="hint">No projects yet.</p>}
      </div>
    </div>
  );
}
