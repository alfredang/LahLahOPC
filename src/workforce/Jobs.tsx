// Every agent's schedules in one list, on two pages (spec sections 27 and 36). Schedules ▸ Scheduled jobs is where a
// job is made and timed; Workflows ▸ Agentic workflows opens each job as a flow of boxes with its executions.
import { ArrowLeft, CalendarClock, Clock, Pause, Pencil, Play, RefreshCw, Search, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { duration, seconds } from "../../shared/workforce/live";
import { nextRun, owedRun, scheduleProblem, scheduleSummary, scheduleWords } from "../../shared/workforce/schedule";
import { coordinator, enabledAgent, newSchedule, projectById } from "../../shared/workforce/team";
import { readChannelKey } from "../../shared/workforce/channels";
import { JOB_SHOWS, JOB_STATE, flowChart, flowSummary, jobRuns, jobShows, jobStatus, jobSteps, jobSummary, runLabel, startedBy, type JobShow } from "../../shared/workforce/workflow";
import type { Member, Schedule, Team } from "../../shared/workforce/types";
import { AllRuns } from "./AllRuns";
import { ExecRow, when } from "./ExecRow";
import { FlowChart } from "./FlowChart";
import { Onboarding, OnboardingRow } from "./Onboarding";
import { thisComputer, tray } from "../platform";
import { ConfirmButton } from "./ConfirmButton";
import { ScheduleFields, runTime } from "./ScheduleFields";
import { LAYOUTS, Modal, Seg, StartTeam, Switch, attempt, clock, nameOf, useLayout, useNow, useShell } from "./ui";

/** The next run as this computer will start it: an interval counts from its last run, or from when the job was first seen. */
function upcoming(s: Schedule, firstSeen: string | undefined, now: Date): Date | null {
  const next = s.kind === "interval" ? owedRun(s, firstSeen ? new Date(firstSeen) : now) : nextRun(s, now);
  return next && next < now ? now : next;
}

/** The first row of the list: agent onboarding (spec section 29), which is not a job with times. */
const ONBOARDING_ROW = "onboarding";
interface Job { agent: Member; schedule: Schedule; next: Date | null }
/** "jobs": Schedules ▸ Scheduled jobs. "workflows": Workflows ▸ Agentic workflows. */
export type JobsMode = "jobs" | "workflows";
/** The job whose workflow opens when Agentic workflows is next shown: set by "Open the workflow" on Scheduled jobs. */
let jobToOpen = "";

export function Jobs({ state, mode }: { state: WorkforceState; mode: JobsMode }) {
  const { team, device } = state;
  const shell = useShell();
  const [editing, setEditing] = useState<{ memberId: string; schedule: Schedule; isNew: boolean } | null>(null);
  const [error, setError] = useState("");
  /** The workflow that is open, by the id of its job. */
  const [openJob, setOpenJob] = useState(() => {
    const id = mode === "workflows" ? jobToOpen : "";
    jobToOpen = "";
    return id;
  });
  /** The workflow was opened by its status, so it opens on its executions. */
  const [onRuns, setOnRuns] = useState(false);
  const flows = mode === "workflows";
  const [list, setList] = useState<"workflows" | "runs">("workflows");
  const [now, setNow] = useState(() => new Date());
  const [layout, setLayout] = useLayout("workflows.layout");
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const agents = team.members.filter((m) => m.kind === "agent");
  const jobs: Job[] = agents.flatMap((agent) => agent.schedules.map((schedule) => ({
    agent, schedule, next: schedule.enabled && agent.enabled && !scheduleProblem(schedule) ? upcoming(schedule, device.firstSeen[schedule.id], now) : null,
  }))).sort((a, b) => (a.next?.getTime() ?? Infinity) - (b.next?.getTime() ?? Infinity) || a.schedule.name.localeCompare(b.schedule.name));
  const edit = (op: Parameters<typeof window.workforce.edit>[0]) => void attempt(window.workforce.edit(op), setError);
  /** From the list it opens the live view; from the workflow it stays there, where the boxes show how it goes. */
  const runNow = async (job: Job, stay = false) => {
    if (!(await shell.consent())) return;
    if ((await attempt(window.workforce.run(job.agent.id, job.schedule.prompt, job.schedule.id), setError)) && !stay) shell.go("tasks", "live");
  };

  if (flows && openJob === ONBOARDING_ROW) return <Onboarding state={state} onBack={() => setOpenJob("")} />;
  const opened = flows ? jobs.find((j) => j.schedule.id === openJob) : undefined;
  const editor = editing && <JobEditor key={editing.schedule.id} {...editing} agents={agents} team={team} onClose={() => setEditing(null)} />;
  if (opened) return (
    <>
      <Workflow state={state} job={opened} start={onRuns ? "execution" : "workflow"} onBack={() => setOpenJob("")} onRun={() => void runNow(opened, true)} onEdit={() => setEditing({ memberId: opened.agent.id, schedule: opened.schedule, isNew: false })}
        onPause={() => edit({ type: "schedule.save", memberId: opened.agent.id, schedule: { ...opened.schedule, enabled: !opened.schedule.enabled } })} error={error} />
      {editor}
    </>
  );

  const views = flows && agents.length > 0 && <Seg<"workflows" | "runs"> label="Workflows or the executions of all" value={list} options={[["workflows", "Workflows"], ["runs", "Execution"]]} onPick={setList} />;
  if (flows && list === "runs") return (
    <div className="wf">
      <div className="wf-bar"><p>The executions of every workflow, the newest first. What matters to you is also in CEO Update.</p>{views}</div>
      <AllRuns state={state} />
    </div>
  );
  return (
    <div className="wf">
      <div className="wf-bar">
        {flows
          ? <p>Agentic workflows: work your agents do on a timetable. Open one to see its steps and its executions. They run while LahLah OPC is open or in the {tray}.</p>
          : <p>Scheduled jobs: give an agent work to do at set times. Each job is an agentic workflow: its steps and executions are under Workflows.</p>}
        {views}
        <Seg label="Show as" value={layout} options={LAYOUTS} onPick={setLayout} />
        {agents.length > 0
          ? flows ? <button className="btn" onClick={() => shell.go("jobs")}><Clock size={13} />Scheduled jobs</button>
            : <button className="btn primary" onClick={() => setEditing({ memberId: (coordinator(team) ?? agents[0]).id, schedule: newSchedule(), isNew: true })}>New scheduled job</button>
          : team.members.length === 0 ? <StartTeam onError={setError} /> : <button className="btn" onClick={() => shell.go("agent")}>Add an agent first</button>}
      </div>
      {!device.runOnThisDevice && <p className="run-error" role="status">Agents are switched off on {thisComputer}, so no job starts here. Turn on “Run agents on {thisComputer}” in Settings.</p>}
      {device.runOnThisDevice && !device.consent && jobs.length > 0 && (
        <div className="wf-bar"><p className="run-error" role="status">Jobs start after you agree to what agents send to your model provider.</p><button className="btn" onClick={() => void shell.consent()}>Review and agree</button></div>
      )}
      {error && <p className="run-error" role="alert">{error}</p>}
      {jobs.length === 0 && flows && agents.length > 0 && <p className="empty">No scheduled job yet. Make one under Schedules ▸ Scheduled jobs, and it is drawn here as a workflow.</p>}
      {jobs.length === 0 && !flows && <p className="empty">No scheduled jobs yet. Try a morning brief: every day at 7:00, “List today's appointments and the three tasks that matter most.”</p>}
      {flows && jobs.length > 0 && <p className="job-summary" data-job-summary>{jobSummary(jobs.map(({ schedule: s }) => jobStatus(state.runs, s.id, s.lastRunAt).state))}</p>}
      {(jobs.length > 0 || (flows && agents.length > 0)) && (
        <ul className={`rows members${layout === "cards" ? " cards" : ""}`} aria-label={flows ? "Agentic workflows" : "Scheduled jobs"} data-layout={layout}>
          {flows && agents.length > 0 && <OnboardingRow team={team} onOpen={() => setOpenJob(ONBOARDING_ROW)} />}
          {jobs.map(({ agent, schedule: s, next }) => {
            const name = s.name || "Untitled job";
            return (
              <li key={s.id} className={`row member${next ? "" : " off"}`} data-job={name}>
                <span className="avatar">{flows ? <CalendarClock size={16} /> : <Clock size={16} />}</span>
                <button type="button" className="body" title={flows ? "Open the workflow" : "Edit the job"} onClick={() => (flows ? (setOnRuns(false), setOpenJob(s.id)) : setEditing({ memberId: agent.id, schedule: s, isNew: false }))}>
                  <span className="title">{name}<span className="tag">{agent.name}</span>{flows && <span className={`badge ${s.enabled ? "st-completed" : "st-stopped"}`} data-job-status>{s.enabled ? "Active" : "Paused"}</span>}</span>
                  <span className="meta">
                    <span>{flows ? scheduleWords(s) : scheduleSummary(s)}</span>
                    {projectById(team, s.projectId) && <span className="clip" data-job-project>Project {projectById(team, s.projectId)!.name}</span>}
                    <span className="clip">{next ? `Next run ${runTime(next)}` : !s.enabled ? "Off" : !agent.enabled ? `${agent.name} is stopped` : "Never runs"}</span>
                    {!flows && s.lastRunAt && <span className="clip">Last run {clock(s.lastRunAt)}</span>}
                  </span>
                </button>
                {flows && <JobStanding runs={state.runs} job={s} name={name} onOpen={() => { setOnRuns(true); setOpenJob(s.id); }} />}
                {!flows && <Switch label={`${name} on`} checked={s.enabled} onChange={(enabled) => edit({ type: "schedule.save", memberId: agent.id, schedule: { ...s, enabled } })} />}
                <button type="button" className="icon" aria-label={`Run ${name} now`} title="Run now" disabled={!enabledAgent(agent)} onClick={() => void runNow({ agent, schedule: s, next })}><Play size={15} /></button>
                {!flows && <button type="button" className="icon" aria-label={`Open the workflow of ${name}`} title="Open the workflow" onClick={() => { jobToOpen = s.id; shell.go("workflows"); }}><CalendarClock size={15} /></button>}
                {!flows && <button type="button" className="icon" aria-label={`Edit ${name}`} title="Edit" onClick={() => setEditing({ memberId: agent.id, schedule: s, isNew: false })}><Pencil size={15} /></button>}
                {!flows && <ConfirmButton label="Delete" onConfirm={() => edit({ type: "schedule.delete", id: s.id })} />}
              </li>
            );
          })}
        </ul>
      )}
      {editor}
    </div>
  );
}

/** How the newest execution of a workflow went, and its last ones as marks (spec section 47). A press opens the executions. */
function JobStanding({ runs, job, name, onOpen }: { runs: WorkforceState["runs"]; job: Schedule; name: string; onOpen(): void }) {
  const { state, marks, error } = jobStatus(runs, job.id, job.lastRunAt);
  const now = new Date(), at = marks[0]?.at ?? job.lastRunAt;
  const look = (s: typeof state) => (s === "never" || s === "earlier" ? "stopped" : s);
  return (
    <button type="button" className="job-standing" title={`Open the executions of ${name}`} data-standing={state} onClick={onOpen}>
      <span className="line">
        <span className={`badge dot st-${look(state)}`}>{JOB_STATE[state]}</span>
        {at && <span className="when">{when(at, now)}{marks[0]?.ended && ` · ${duration(seconds(at, marks[0].ended))}`}</span>}
        <span className="job-marks">{[...marks].reverse().map((m) => <i key={m.id} className={look(m.state)} title={`${JOB_STATE[m.state]}, ${when(m.at, now)}`} />)}</span>
      </span>
      {error && <span className="why">{error}</span>}
    </button>
  );
}

/** One job as a workflow: its flowchart, and the table of its executions (spec section 40). */
function Workflow({ state, job, start, onBack, onRun, onPause, onEdit, error }: { state: WorkforceState; job: Job; start: "workflow" | "execution"; onBack(): void; onRun(): void; onPause(): void; onEdit(): void; error: string }) {
  const { team } = state;
  const { agent, schedule: s, next } = job;
  const [tab, setTab] = useState<"workflow" | "execution">(start);
  const [show, setShow] = useState<JobShow>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState("");
  const [, refresh] = useState(0);
  const [problem, setProblem] = useState("");
  const runs = jobRuns(state.runs, s.id);
  const time = useNow(runs.some((r) => r.status === "running"));
  const name = s.name || "Untitled job";
  const phone = Object.entries(state.device.channels).some(([key, link]) => readChannelKey(key)?.memberId === agent.id && link.sendsScheduled && !!link.user);
  const last = tab === "workflow" && runs[0] ? jobSteps(state.runs, runs[0], (id) => nameOf(team, id) || "A removed member") : [];
  const nodes = flowChart({ agent: agent.name, prompt: s.prompt, times: scheduleWords(s), next: next ? `Next run ${runTime(next)}` : s.enabled ? "No next run" : "Paused: no next run", device: thisComputer, phone, tells: s.tells }, last);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = runs.filter((r) => jobShows(r, show) && words.every((w) => `${runLabel(r.id)} ${agent.name} ${startedBy(r)} ${r.output} ${r.error}`.toLowerCase().includes(w)));
  return (
    <div className="wf" data-workflow={name}>
      <div className="wf-bar">
        <button type="button" className="btn" onClick={onBack}><ArrowLeft size={13} />All workflows</button>
        <h2 className="flow-name">{name}</h2>
        <Seg<"workflow" | "execution"> label="Workflow or its executions" value={tab} options={[["workflow", "Workflow"], ["execution", "Execution"]]} onPick={setTab} />
      </div>
      {(error || problem) && <p className="run-error" role="alert">{error || problem}</p>}
      <div className="wf-bar flow-bar">
        <span className={`badge ${s.enabled ? "st-completed" : "st-stopped"}`} data-flow-status>{s.enabled ? "Active" : "Paused"}</span>
        {s.changedAt && <small data-flow-updated>Workflow updated: {clock(s.changedAt)}</small>}
        <span className="grow" />
        <button type="button" className="btn" onClick={onEdit}><Pencil size={13} />Edit</button>
        <button type="button" className="btn" onClick={onPause}>{s.enabled ? <Pause size={13} /> : <Play size={13} />}{s.enabled ? "Pause" : "Resume"}</button>
        <button type="button" className="btn primary" disabled={!enabledAgent(agent)} onClick={onRun}><Play size={13} />Run now</button>
      </div>
      {tab === "workflow" ? (
        <>
          <p className="flow-about" data-flow-summary>{flowSummary(s.prompt) || "No instructions yet."}</p>
          <FlowChart nodes={nodes} team={team} agent={agent} />
        </>
      ) : (
        <>
          <div className="wf-bar ex-bar">
            <div className="pills" role="radiogroup" aria-label="Show">
              {JOB_SHOWS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={show === id} data-show={id} onClick={() => setShow(id)}>{label} <span className="count">({runs.filter((r) => jobShows(r, id)).length})</span></button>)}
            </div>
            <label className="search">
              <Search size={15} />
              <input aria-label="Search executions" placeholder="Search executions" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
            </label>
            <button type="button" className="btn" aria-label="Refresh" onClick={() => refresh((n) => n + 1)}><RefreshCw size={13} />Refresh</button>
          </div>
          {runs.length === 0 ? <p className="empty">This workflow has not run yet. Press “Run now”, or wait for its next time.</p> : (
            <div className="ex-wrap">
              <table className="ex-table" aria-label="Executions">
                <thead><tr><th>Status</th><th>Execution</th><th>Start time</th><th>End time</th><th>Duration</th><th>Steps</th></tr></thead>
                <tbody>
                  {listed.slice(0, 100).map((r) => (
                    <ExecRow key={r.id} state={state} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? "" : r.id)} time={time} workflow
                      extra={r.status === "running" && <button type="button" className="btn slim ex-stop" aria-label="Stop this execution" onClick={() => void attempt(window.workforce.stopRun(r.id), setProblem)}><Square size={11} />Stop</button>} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {runs.length > 0 && listed.length === 0 && <p>No execution matches.</p>}
        </>
      )}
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
            {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}{m.enabled ? "" : " (stopped)"}</option>)}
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
