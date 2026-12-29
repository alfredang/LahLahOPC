// A task's own page (spec section 33): the task as the CEO gave it, who works on it drawn as the team, and every
// execution. `TaskMarks` is what its row on the Tasks list says: status and assignee.
import { ArrowLeft, Pencil, User } from "lucide-react";
import type { WorkforceState } from "../../shared/bridge";
import type { Item } from "../../shared/types";
import { TASK_STATUS, taskFacts } from "../../shared/workforce/given";
import { ceoOf } from "../../shared/workforce/team";
import { when } from "../format";
import { Avatar } from "./Avatar";
import { STATUS_NAME } from "./Board";
import { GiveToTeam } from "./GiveToTeam";
import { LiveTeam } from "./LiveTeam";
import { TaskExecutions } from "./TaskExecutions";
import { clock, useShell } from "./ui";

export function TaskMarks({ item, state }: { item: Item; state: WorkforceState }) {
  const { status, assignee } = taskFacts(item, state);
  return (
    <span className="task-marks">
      <span className={`tag status ${status}`} data-task-status={status}>{TASK_STATUS[status]}</span>
      <span className="task-who clip" data-task-assignee title="Assignee"><User size={12} />{assignee}</span>
    </span>
  );
}

export function TaskPage({ item, state, now, onBack, onEdit, onError }: { item: Item; state: WorkforceState; now: number; onBack(): void; onEdit(): void; onError(message: string): void }) {
  const shell = useShell();
  const { team } = state;
  const { status, assignee, project, runs, card } = taskFacts(item, state);
  const top = runs[0];
  const person = card ? team.members.find((m) => m.id === card.assigneeId) : undefined;
  return (
    <div className="wf task-page" data-task-page={item.title}>
      <div className="wf-bar"><button type="button" className="btn slim" onClick={onBack}><ArrowLeft size={13} />Tasks</button></div>
      <div className="card">
        <div className="task-head">
          <h2>{item.title}</h2>
          <span className={`tag status ${status}`} data-task-status={status}>{TASK_STATUS[status]}</span>
          <span className="grow" />
          {!item.done && <GiveToTeam itemId={item.id} title={item.title} projectId={item.projectId} state={state} onError={onError} />}
          <button type="button" className="btn" onClick={onEdit}><Pencil size={13} />Edit</button>
        </div>
        {item.notes && <p className="task-notes">{item.notes}</p>}
        <dl className="task-facts">
          <div><dt>Given by</dt><dd>{ceoOf(team)?.name || "You"}</dd></div>
          <div><dt>Created</dt><dd>{clock(new Date(item.createdAt).toISOString())}</dd></div>
          <div><dt>Due</dt><dd>{item.date !== null ? when(item.date, now) : "No date"}</dd></div>
          <div><dt>Project</dt><dd data-task-project>{project ?? "No project"}</dd></div>
          <div><dt>Assignee</dt><dd data-task-assignee>{assignee}</dd></div>
          <div><dt>Executions</dt><dd>{runs.length}</dd></div>
        </dl>
      </div>
      <h2>Who works on it</h2>
      {top ? <LiveTeam state={state} show={top.id} only /> : card ? (
        <div className="card task-card" data-task-card>
          <Avatar team={team} member={person} size={40} />
          <p><b>{person?.name ?? "No one yet"}</b><br />On the board: {STATUS_NAME[card.status]}. {person?.kind === "human" ? "No agent works on it." : "The team's lead assigns it."}</p>
          <button type="button" className="btn" onClick={() => shell.go("tasks", "board")}>Show the board</button>
        </div>
      ) : <p className="empty" data-no-one>No one yet. Assign this task to a team, an agent or a person to start it.</p>}
      <h2>Execution history</h2>
      <TaskExecutions state={state} itemId={item.id} title={item.title} />
    </div>
  );
}
