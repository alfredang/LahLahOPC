// Execution, a view of the Tasks page (spec sections 19 and 22): every task as a row of a table, which opens to its
// steps as boxes joined by arrows; below it the log, a line per event, newest first and live.
import { ArrowRight, Check, Copy, Ellipsis, FolderOpen, Search, X } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { bossOf, duration, seconds } from "../../shared/workforce/live";
import { allTasks, assignedTo, endOf, executionLog, isPersonal, logDay, logSize, logText, logTime, type LogLine } from "../../shared/workforce/log";
import { EXEC_STATUS, STEP_STATE, execStatus, execSteps, filterTasks, stepLine, type ExecShow, type ExecStep } from "../../shared/workforce/steps";
import type { Run } from "../../shared/workforce/types";
import { Avatar } from "./Avatar";
import { topRuns } from "./Runs";
import { thisComputer } from "../platform";
import { attempt, clock, nameOf, useNow } from "./ui";

const PAGE = 200, ROWS = 50;
const plural = (n: number) => `${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`;
const firstWords = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 48).trimEnd()}…` : t; };
const SHOWS: [ExecShow, string][] = [["all", "All"], ["running", "Running"], ["completed", "Completed"], ["failed", "Failed"]];
const OUTSIDE: Partial<Record<Run["origin"], string>> = { schedule: "Schedule", webhook: "Webhook", card: "Board" };
/** 09:02, with the day when it is not today. */
const when = (at: string, now: Date) => { const day = logDay(at, now); return `${day === "Today" ? "" : `${day === "Yesterday" ? day : day.replace(` ${now.getFullYear()}`, "")} `}${logTime(at).slice(0, 5)}`; };
const stateIcon = (s: ExecStep) => (s.state === "done" ? <Check size={12} strokeWidth={3.5} /> : s.state === "failed" ? <X size={12} strokeWidth={3.5} /> : s.state === "running" ? <Ellipsis size={13} strokeWidth={3} /> : null);

/** `pick` is a task picked elsewhere, to open on it. */
export function Execution({ state, pick }: { state: WorkforceState; pick: string | null }) {
  const { team } = state;
  const runs = useMemo(() => allTasks(team, state.runs), [team, state.runs]);
  const [task, setTask] = useState(pick ?? "");
  const [member, setMember] = useState("");
  const [show, setShow] = useState<ExecShow>("all");
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(PAGE);
  const [rows, setRows] = useState(ROWS);
  const [opened, setOpened] = useState<string[]>([]);
  /** The box picked in the open task: what that agent was asked and answered. */
  const [box, setBox] = useState("");
  const [note, setNote] = useState("");
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const tasks = topRuns(runs);
  const members = [...new Set(runs.map((r) => r.memberId))].sort((a, b) => name(a).localeCompare(name(b)));
  const words = (r: Run) => `${name(r.memberId)}\n${assignedTo(team, r)}`;
  const listed = filterTasks(tasks, show, query, words);
  // A pick that was cleared from the history no longer filters.
  const filter = { task: tasks.some((r) => r.id === task) ? task : "", member: members.includes(member) ? member : "" };
  const passing = useMemo(() => new Set(listed.map((r) => r.id)), [runs, team, show, query]);
  const lines = useMemo(() => executionLog(runs, { ...filter, to: (r) => assignedTo(team, r) }).filter((l) => passing.has(l.taskId)), [runs, team, filter.task, filter.member, passing]);
  const time = useNow(tasks.some((r) => r.status === "running"));
  const folder = (
    <button type="button" className="btn" title={`Every finished task is kept there as text, one file per day, on ${thisComputer}`}
      onClick={() => void attempt(window.workforce.openLogFolder(), setNote)}><FolderOpen size={13} />Open log folder</button>
  );
  if (runs.length === 0) return <div className="wf-bar"><p>Nothing has run yet. Give the team a task above, and every step will show here.</p>{folder}<span className="hint" role="status">{note}</span></div>;

  const total = logSize(runs);
  const shown = lines.slice(0, count);
  const days: { day: string; lines: LogLine[] }[] = [];
  const now = new Date();
  for (const l of shown) {
    const day = logDay(l.at, now);
    if (days.at(-1)?.day !== day) days.push({ day, lines: [] });
    days.at(-1)!.lines.push(l);
  }
  const copy = async () => {
    setNote(await navigator.clipboard.writeText(logText(shown, name)).then(() => "Copied", () => "Could not copy"));
    setTimeout(() => setNote(""), 2000);
  };
  const first = <T,>(set: (v: T) => void) => (v: T) => { set(v); setCount(PAGE); };
  const pickTask = (id: string) => { first(setTask)(id); setBox(""); };
  // The task picked is always in the table, whatever the filters say.
  const picked = tasks.find((r) => r.id === filter.task);
  const table = [...(picked && !listed.slice(0, rows).includes(picked) ? [picked] : []), ...listed.slice(0, rows)];
  return (
    <>
      <div className="wf-bar ex-bar">
        <div className="seg" role="radiogroup" aria-label="Show">
          {SHOWS.map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={show === id} data-show={id} onClick={() => first<ExecShow>(setShow)(id)}>{label}<span className="count">{filterTasks(tasks, id, "", words).length}</span></button>
          ))}
        </div>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search executions" placeholder="Search" value={query} onChange={(e) => first(setQuery)(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => first(setQuery)("")}><X size={14} /></button>}
        </label>
      </div>
      <div className="ex-wrap">
        <table className="ex-table" aria-label="Executions">
          <thead><tr><th>Status</th><th>Task</th><th>Started</th><th>Ended</th><th>Duration</th><th>Steps</th></tr></thead>
          <tbody>
            {table.map((r) => {
              const status = execStatus(r), open = r.id === filter.task;
              const end = endOf(r, state.runs);
              const steps = execSteps(state.runs, r, bossOf(team.members, r), name);
              const who = team.members.find((m) => m.id === r.memberId);
              const by = (s: ExecStep) => (s.memberId ? name(s.memberId) : OUTSIDE[r.origin] ?? "You");
              const said = open ? steps.find((s) => s.key === box) : undefined;
              return (
                <Fragment key={r.id}>
                  <tr className={`ex-task ${status}${open ? " open" : ""}`} data-task={r.id} data-status={status}>
                    <td><span className={`badge st-${status}`} data-pill>{EXEC_STATUS[status]}</span></td>
                    <td className="ex-what">
                      <button type="button" className="ex-open" aria-expanded={open} title={open ? "Hide the steps" : "Show the steps"} onClick={() => pickTask(open ? "" : r.id)}>
                        <Avatar team={team} member={who} size={28} />
                        <span><b className="clip">{firstWords(r.input) || "Untitled task"}</b><small className="clip" data-who>{assignedTo(team, r)}{who && assignedTo(team, r) !== who.name ? ` · ${who.name}` : ""}</small></span>
                      </button>
                    </td>
                    <td data-started>{when(r.startedAt, now)}</td>
                    <td data-ended>{end ? when(end, now) : isPersonal(r) ? `Waiting for ${name(r.memberId)}` : ""}</td>
                    <td data-duration>{duration(seconds(r.startedAt, end ?? time))}</td>
                    <td className="ex-progress">
                      <span className="ex-marks" aria-hidden="true">{steps.map((s) => <i key={s.key} className={s.state} />)}</span>
                      <small data-step-line>{stepLine(steps, status)}</small>
                    </td>
                  </tr>
                  {open && (
                    <tr className="ex-detail">
                      <td colSpan={6}>
                        <ol className="ex-boxes" aria-label="Steps">
                          {steps.map((s) => (
                            <li key={s.key}>
                              {s.n > 1 && <ArrowRight className="ex-arrow" size={16} aria-hidden="true" />}
                              <button type="button" className={`ex-box ${s.state}`} data-step={s.title} data-state={s.state} aria-pressed={box === s.key} onClick={() => setBox(box === s.key ? "" : s.key)}>
                                <span className="ex-n">{s.n}</span>
                                <span className="ex-by"><Avatar team={team} member={s.memberId ? team.members.find((m) => m.id === s.memberId) : null} size={22} /><span className="clip">{by(s)}</span></span>
                                <b>{s.title}</b>
                                <span className="ex-state">{stateIcon(s)}{STEP_STATE[s.state]}{s.at ? ` · ${logTime(s.at).slice(0, 5)}` : ""}</span>
                                <small className={s.bad ? "bad" : undefined}>{s.detail}</small>
                              </button>
                            </li>
                          ))}
                        </ol>
                        {said ? (
                          <div className="ex-said" data-said>
                            <b>{name(runs.find((x) => x.id === said.runId)?.memberId ?? r.memberId)} was asked</b>
                            <div className="output">{said.asked}</div>
                            <b>and answered</b>
                            {said.answered ? <div className={`output${said.bad ? " bad" : ""}`}>{said.answered}</div> : <p>Nothing yet.</p>}
                          </div>
                        ) : <p className="hint">Pick a step to see what was asked and what was answered. The log of this task is below.</p>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {listed.length === 0 && !picked && <p>No task matches.</p>}
      {listed.length > rows && <button type="button" className="btn ex-more" onClick={() => setRows(rows + ROWS)}>Show more tasks ({(listed.length - rows).toLocaleString()} not shown)</button>}
      <h2>Log</h2>
      <div className="wf-bar ex-bar">
        <select className="field" aria-label="Task" value={filter.task} onChange={(e) => pickTask(e.target.value)}>
          <option value="">All tasks</option>
          {tasks.map((r) => <option key={r.id} value={r.id}>{firstWords(r.input)} · {clock(r.startedAt)}</option>)}
        </select>
        <select className="field" aria-label="Who" value={filter.member} onChange={(e) => first(setMember)(e.target.value)}>
          <option value="">Everyone</option>
          {members.map((id) => <option key={id} value={id}>{name(id)}</option>)}
        </select>
        <button type="button" className="btn" disabled={shown.length === 0} onClick={() => void copy()}><Copy size={13} />Copy log</button>
        {folder}
        <span className="hint" data-log-count>{lines.length === total ? plural(total) : `${lines.length.toLocaleString()} of ${plural(total)}`}</span>
        <span className="hint" role="status">{note}</span>
      </div>
      {lines.length === 0 && <p>Nothing matches.</p>}
      {days.map(({ day, lines: of }) => (
        <section key={day} className="ex-day" aria-label={day}>
          <h2>{day}</h2>
          <ol className="ex-log">
            {of.map((l) => {
              const expanded = opened.includes(l.id);
              return (
                <li key={l.id} data-event={l.event}>
                  <button type="button" className="ex-line" aria-expanded={expanded} onClick={() => setOpened(expanded ? opened.filter((x) => x !== l.id) : [...opened, l.id])}>
                    <time dateTime={l.at}>{logTime(l.at)}</time>
                    <b className="clip">{name(l.memberId)}</b>
                    <span className="ex-event">{l.event}</span>
                    <span className="clip">{l.title && <span className="ex-title">{l.title}</span>}{l.title && l.detail && " · "}{l.detail.slice(0, 300)}</span>
                  </button>
                  {expanded && <div className="ex-full">{l.title && <b>{l.title}</b>}{l.detail && <div>{l.detail}</div>}{!l.title && !l.detail && "No text."}</div>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {lines.length > count && <button type="button" className="btn ex-more" onClick={() => setCount(count + PAGE)}>Show more ({(lines.length - count).toLocaleString()} not shown)</button>}
    </>
  );
}
