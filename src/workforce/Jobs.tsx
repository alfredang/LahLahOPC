// Scheduled jobs: every agent's schedules in one list, and a form to add one without opening the agent.
import { CalendarClock, Pencil, Play } from "lucide-react";
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { nextRun, owedRun, scheduleProblem, scheduleSummary } from "../../shared/workforce/schedule";
import { coordinator, enabledAgent, newSchedule, projectById } from "../../shared/workforce/team";
import type { Member, Schedule, Team } from "../../shared/workforce/types";
import { thisComputer, tray } from "../platform";
import { ConfirmButton } from "./ConfirmButton";
import { ScheduleFields, runTime } from "./ScheduleFields";
import { Modal, StartTeam, Switch, attempt, clock, useShell } from "./ui";

/** The next run as this computer will start it: an interval counts from its last run, or from when the job was first seen. */
function upcoming(s: Schedule, firstSeen: string | undefined, now: Date): Date | null {
  const next = s.kind === "interval" ? owedRun(s, firstSeen ? new Date(firstSeen) : now) : nextRun(s, now);
  return next && next < now ? now : next;
}

interface Job { agent: Member; schedule: Schedule; next: Date | null }

export function Jobs({ state }: { state: WorkforceState }) {
  const { team, device } = state;
  const shell = useShell();
  const [editing, setEditing] = useState<{ memberId: string; schedule: Schedule; isNew: boolean } | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const agents = team.members.filter((m) => m.kind === "agent");
  const jobs: Job[] = agents.flatMap((agent) => agent.schedules.map((schedule) => ({
    agent, schedule, next: schedule.enabled && agent.enabled && !scheduleProblem(schedule) ? upcoming(schedule, device.firstSeen[schedule.id], now) : null,
  }))).sort((a, b) => (a.next?.getTime() ?? Infinity) - (b.next?.getTime() ?? Infinity) || a.schedule.name.localeCompare(b.schedule.name));
  const edit = (op: Parameters<typeof window.workforce.edit>[0]) => void attempt(window.workforce.edit(op), setError);
  const runNow = async (job: Job) => {
    if (!(await shell.consent())) return;
    if (await attempt(window.workforce.run(job.agent.id, job.schedule.prompt, job.schedule.id), setError)) shell.go("tasks", "live");
  };

  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Work your agents do on a timetable. Jobs run while LahLah OPC is open or in the {tray}.</p>
        {agents.length > 0
          ? <button className="btn primary" onClick={() => setEditing({ memberId: (coordinator(team) ?? agents[0]).id, schedule: newSchedule(), isNew: true })}>New scheduled job</button>
          : team.members.length === 0 ? <StartTeam onError={setError} /> : <button className="btn" onClick={() => shell.go("agent")}>Add an agent first</button>}
      </div>
      {!device.runOnThisDevice && <p className="run-error" role="status">Agents are switched off on {thisComputer}, so no job starts here. Turn on “Run agents on {thisComputer}” in Settings.</p>}
      {device.runOnThisDevice && !device.consent && jobs.length > 0 && (
        <div className="wf-bar"><p className="run-error" role="status">Jobs start after you agree to what agents send to your model provider.</p><button className="btn" onClick={() => void shell.consent()}>Review and agree</button></div>
      )}
      {error && <p className="run-error" role="alert">{error}</p>}
      {jobs.length === 0 ? <p className="empty">No scheduled jobs yet. Try a morning brief: every day at 7:00, “List today's appointments and the three to-dos that matter most.”</p> : (
        <ul className="rows members" aria-label="Scheduled jobs">
          {jobs.map(({ agent, schedule: s, next }) => {
            const name = s.name || "Untitled job";
            return (
              <li key={s.id} className={`row member${next ? "" : " off"}`} data-job={name}>
                <span className="avatar"><CalendarClock size={16} /></span>
                <button type="button" className="body" onClick={() => setEditing({ memberId: agent.id, schedule: s, isNew: false })}>
                  <span className="title">{name}<span className="tag">{agent.name}</span></span>
                  <span className="meta">
                    <span>{scheduleSummary(s)}</span>
                    {projectById(team, s.projectId) && <span className="clip" data-job-project>Project {projectById(team, s.projectId)!.name}</span>}
                    <span className="clip">{next ? `Next run ${runTime(next)}` : !s.enabled ? "Off" : !agent.enabled ? `${agent.name} is switched off` : "Never runs"}</span>
                    {s.lastRunAt && <span className="clip">Last run {clock(s.lastRunAt)}</span>}
                  </span>
                </button>
                <Switch label={`${name} on`} checked={s.enabled} onChange={(enabled) => edit({ type: "schedule.save", memberId: agent.id, schedule: { ...s, enabled } })} />
                <button type="button" className="icon" aria-label={`Run ${name} now`} title="Run now" disabled={!enabledAgent(agent)} onClick={() => void runNow({ agent, schedule: s, next })}><Play size={15} /></button>
                <button type="button" className="icon" aria-label={`Edit ${name}`} title="Edit" onClick={() => setEditing({ memberId: agent.id, schedule: s, isNew: false })}><Pencil size={15} /></button>
                <ConfirmButton label="Delete" onConfirm={() => edit({ type: "schedule.delete", id: s.id })} />
              </li>
            );
          })}
        </ul>
      )}
      {editing && <JobEditor key={editing.schedule.id} {...editing} agents={agents} team={team} onClose={() => setEditing(null)} />}
    </div>
  );
}

function JobEditor({ memberId, schedule, isNew, agents, team, onClose }: { memberId: string; schedule: Schedule; isNew: boolean; agents: Member[]; team: Team; onClose(): void }) {
  const [who, setWho] = useState(memberId);
  const [draft, setDraft] = useState(schedule);
  const [error, setError] = useState("");
  return (
    <Modal title={isNew ? "New scheduled job" : "Edit scheduled job"} wide onClose={onClose}>
      <form className="editor" onSubmit={async (e) => {
        e.preventDefault();
        if (await attempt(window.workforce.edit({ type: "schedule.save", memberId: who, schedule: draft }), setError)) onClose();
      }}>
        <label>Agent
          <select className="field" autoFocus value={who} onChange={(e) => setWho(e.target.value)}>
            {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}{m.enabled ? "" : " (switched off)"}</option>)}
          </select>
        </label>
        <ScheduleFields schedule={draft} team={team} onChange={(patch) => setDraft({ ...draft, ...patch })} />
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}
