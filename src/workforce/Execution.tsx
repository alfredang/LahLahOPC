// Execution, a view of the Tasks page (spec sections 19 and 22): every task as a row of a table, which opens to its
// steps as boxes joined by arrows; below it the log, a line per event, newest first and live.
import { Copy, FolderOpen, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { allTasks, assignedTo, executionLog, logDay, logSize, logText, logTime, type LogLine } from "../../shared/workforce/log";
import { filterTasks, type ExecShow } from "../../shared/workforce/steps";
import type { Run } from "../../shared/workforce/types";
import { ExecRow, firstWords } from "./ExecRow";
import { topRuns } from "./Runs";
import { thisComputer } from "../platform";
import { attempt, clock, nameOf, useNow } from "./ui";

const PAGE = 200, ROWS = 50;
const plural = (n: number) => `${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`;
const SHOWS: [ExecShow, string][] = [["all", "All"], ["running", "Running"], ["completed", "Completed"], ["failed", "Failed"]];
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
  const pickTask = (id: string) => first(setTask)(id);
  // The task picked is always in the table, whatever the filters say.
  const picked = tasks.find((r) => r.id === filter.task);
  const table = [...(picked && !listed.slice(0, rows).includes(picked) ? [picked] : []), ...listed.slice(0, rows)];
  return (
    <>
      <div className="wf-bar ex-bar">
        <div className="pills" role="radiogroup" aria-label="Show">
          {SHOWS.map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={show === id} data-show={id} onClick={() => first<ExecShow>(setShow)(id)}>{label} <span className="count">({filterTasks(tasks, id, "", words).length})</span></button>
          ))}
        </div>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search executions" placeholder="Search tasks" value={query} onChange={(e) => first(setQuery)(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => first(setQuery)("")}><X size={14} /></button>}
        </label>
      </div>
      <div className="ex-wrap">
        <table className="ex-table" aria-label="Executions">
          <thead><tr><th>Status</th><th>Task</th><th>Started</th><th>Ended</th><th>Duration</th><th>Steps</th></tr></thead>
          <tbody>
            {table.map((r) => <ExecRow key={r.id} state={state} run={r} open={r.id === filter.task} onToggle={() => pickTask(r.id === filter.task ? "" : r.id)} time={time} />)}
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
