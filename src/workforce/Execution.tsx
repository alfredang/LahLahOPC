// Execution, a view of the Tasks page: one log of every task on this computer, a line per event, newest first and live.
import { Copy, FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { allTasks, assignedTo, executionLog, isPersonal, logDay, logSize, logText, logTime, type LogLine, type LogShow } from "../../shared/workforce/log";
import { TaskFacts, statusOf, topRuns } from "./Runs";
import { thisComputer } from "../platform";
import { Seg, attempt, clock, nameOf, useNow } from "./ui";

const PAGE = 200, HEADS = 5;
const plural = (n: number) => `${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`;
const firstWords = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 48).trimEnd()}…` : t; };

/** `pick` is a task picked in History, to open on it. */
export function Execution({ state, pick }: { state: WorkforceState; pick: string | null }) {
  const { team } = state;
  const runs = useMemo(() => allTasks(team, state.runs), [team, state.runs]);
  const [task, setTask] = useState(pick ?? "");
  const [member, setMember] = useState("");
  const [show, setShow] = useState<LogShow>("all");
  const [count, setCount] = useState(PAGE);
  const [opened, setOpened] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const tasks = topRuns(runs);
  const members = [...new Set(runs.map((r) => r.memberId))].sort((a, b) => name(a).localeCompare(name(b)));
  // A pick that was cleared from the history no longer filters.
  const filter = { task: tasks.some((r) => r.id === task) ? task : "", member: members.includes(member) ? member : "", show };
  const lines = useMemo(() => executionLog(runs, { ...filter, to: (r) => assignedTo(team, r) }), [runs, team, filter.task, filter.member, show]);
  // The task picked, or those at work and then those that wait for a person.
  const open = tasks.filter((r) => (filter.task ? r.id === filter.task : r.status === "running")).sort((a, b) => Number(isPersonal(a)) - Number(isPersonal(b)));
  const heads = open.slice(0, HEADS);
  const time = useNow(heads.some((r) => r.status === "running"));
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
  return (
    <>
      <div className="wf-bar ex-bar">
        <select className="field" aria-label="Task" value={filter.task} onChange={(e) => first(setTask)(e.target.value)}>
          <option value="">All tasks</option>
          {tasks.map((r) => <option key={r.id} value={r.id}>{firstWords(r.input)} · {clock(r.startedAt)}</option>)}
        </select>
        <select className="field" aria-label="Who" value={filter.member} onChange={(e) => first(setMember)(e.target.value)}>
          <option value="">Everyone</option>
          {members.map((id) => <option key={id} value={id}>{name(id)}</option>)}
        </select>
        <Seg label="Show" value={show} options={[["all", "All"], ["running", "Running"], ["failed", "Failed"]]} onPick={first<LogShow>(setShow)} />
        <button type="button" className="btn" disabled={shown.length === 0} onClick={() => void copy()}><Copy size={13} />Copy log</button>
        {folder}
        <span className="hint" data-log-count>{lines.length === total ? plural(total) : `${lines.length.toLocaleString()} of ${plural(total)}`}</span>
        <span className="hint" role="status">{note}</span>
      </div>
      {heads.map((r) => (
        <div key={r.id} className={`run ex-task ${r.status}`} data-task={r.id}>
          <span className={`badge ${r.status}`}>{statusOf(r)}</span>
          <b className="clip">{r.input.slice(0, 300)}</b>
          <TaskFacts run={r} state={state} now={time} />
        </div>
      ))}
      {open.length > HEADS && <p>{open.length - HEADS} more are running or waiting. Pick a task above to see it.</p>}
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
