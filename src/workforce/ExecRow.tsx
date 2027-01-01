// One task of the execution table (spec section 22): its row, and under it, when open, its steps as boxes joined by
// arrows. Tasks ▸ Execution and the Execution tab of a workflow (section 27) both list their runs with it.
import { ArrowRight, Check, Ellipsis, Minus, Square, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { bossOf, duration, seconds } from "../../shared/workforce/live";
import { assignedTo, endOf, isPersonal, logDay, logTime } from "../../shared/workforce/log";
import { EXEC_STATUS, STEP_STATE, execStatus, execSteps, stepLine, type ExecStep } from "../../shared/workforce/steps";
import type { Run } from "../../shared/workforce/types";
import { jobSteps, runLabel, runSaid, startedBy } from "../../shared/workforce/workflow";
import { Avatar } from "./Avatar";
import { Report } from "./Markdown";
import { nameOf } from "./ui";

const OUTSIDE: Partial<Record<Run["origin"], string>> = { schedule: "Schedule", webhook: "Webhook", a2a: "Another A2A agent", card: "Board" };
export const firstWords = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 48).trimEnd()}…` : t; };
/** 09:02, with the day when it is not today. */
export const when = (at: string, now: Date) => { const day = logDay(at, now); return `${day === "Today" ? "" : `${day === "Yesterday" ? day : day.replace(` ${now.getFullYear()}`, "")} `}${logTime(at).slice(0, 5)}`; };
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** 29 Dec 2026 over 23:36:38. */
const Stamp = ({ at }: { at: string }) => { const d = new Date(at); return <span className="ex-stamp"><span>{d.getDate()} {MONTHS[d.getMonth()]} {d.getFullYear()}</span><span>{logTime(at)}</span></span>; };
const ICON: Record<ExecStep["state"], ReactNode> = {
  done: <Check size={11} strokeWidth={4} />, failed: <X size={11} strokeWidth={4} />, running: <Ellipsis size={12} strokeWidth={3.5} />, stopped: <Square size={8} fill="currentColor" />,
  skipped: <Minus size={11} strokeWidth={4} />, unreported: "?", unreached: null,
};

/**
 * `title` and `sub` say what the row is; left out, they are the task and who it was assigned to. `extra` goes with the pill.
 * `workflow`: the row is on the Execution tab of a workflow (spec section 40), with the run's name, what it said and full times.
 */
export function ExecRow({ state, run: r, open, onToggle, time, title, sub, extra, workflow = false }: { state: WorkforceState; run: Run; open: boolean; onToggle(): void; time: number; title?: string; sub?: string; extra?: ReactNode; workflow?: boolean }) {
  const { team } = state;
  /** The box picked: what that agent was asked and answered. */
  const [box, setBox] = useState("");
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const now = new Date();
  const status = execStatus(r);
  const end = endOf(r, state.runs);
  // A run of a job has the steps of its workflow, on Tasks too.
  const steps = r.job && !r.parentRunId ? jobSteps(state.runs, r, name) : execSteps(state.runs, r, bossOf(team.members, r), name);
  const label = (s: ExecStep) => (workflow && s.state === "running" ? "Processing" : STEP_STATE[s.state]);
  const words = workflow ? runSaid(r, 200) : "";
  const who = team.members.find((m) => m.id === r.memberId);
  const by = (s: ExecStep) => (s.memberId ? name(s.memberId) : r.job ? "" : OUTSIDE[r.origin] ?? "You");
  const said = open ? steps.find((s) => s.key === box) : undefined;
  return (
    <>
      <tr className={`ex-task ${status}${open ? " open" : ""}${workflow ? " wfl" : ""}`} data-task={r.id} data-status={status}>
        <td><span className={`badge dot st-${status}`} data-pill>{workflow && status === "running" ? "Processing" : EXEC_STATUS[status]}</span>{extra}</td>
        <td className="ex-what">
          <button type="button" className="ex-open" aria-expanded={open} title={open ? "Hide the steps" : "Show the steps"} onClick={onToggle}>
            <span><b className="clip" data-run>{workflow ? runLabel(r.id) : title ?? (firstWords(r.input) || "Untitled task")}</b>
              {words && <span className={`ex-words${status === "failed" ? " bad" : ""}`} data-words>{words}</span>}
              <small className="ex-who"><Avatar team={team} member={who} size={18} /><span className="clip" data-who>{workflow ? `${who?.name ?? name(r.memberId)} · ${startedBy(r)}` : sub ?? `${assignedTo(team, r)}${who && assignedTo(team, r) !== who.name ? ` · ${who.name}` : ""}`}</span></small></span>
          </button>
        </td>
        <td data-started>{workflow ? <Stamp at={r.startedAt} /> : when(r.startedAt, now)}</td>
        <td data-ended>{workflow ? (end ? <Stamp at={end} /> : <span className="ex-now">In progress</span>) : end ? when(end, now) : isPersonal(r) ? `Waiting for ${name(r.memberId)}` : "…"}</td>
        <td data-duration>{duration(seconds(r.startedAt, end ?? time))}{workflow && !end && <small className="ex-far">so far</small>}</td>
        <td className="ex-progress">
          <span className="ex-marks" aria-hidden="true">{steps.map((s) => <i key={s.key} className={s.state} title={`${s.title}: ${label(s)}`}>{ICON[s.state]}</i>)}</span>
          <small data-step-line className={steps.some((s) => s.state === "failed") ? "bad" : steps.some((s) => s.state === "stopped") ? "halted" : steps.some((s) => s.state === "running") ? "now" : undefined}>{stepLine(steps, !!r.job)}</small>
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
                    <span className="ex-top"><span className="ex-n">{s.n}</span><span className="ex-state"><i>{ICON[s.state]}</i>{label(s)}</span></span>
                    <b>{s.title}</b>
                    {by(s) && <span className="ex-by"><Avatar team={team} member={s.memberId ? team.members.find((m) => m.id === s.memberId) : null} size={20} /><span className="clip">{by(s)}</span></span>}
                    {s.at && <time dateTime={s.at}>{logTime(s.at)}</time>}
                    <small className={s.bad ? "bad" : undefined}>{s.detail}</small>
                  </button>
                </li>
              ))}
            </ol>
            {said && r.job ? (
              <div className="ex-said" data-said>
                <b>{said.title}</b>
                {said.asked && <><b>Asked</b><div className="output">{said.asked}</div></>}
                {said.detail && <div className={said.bad ? "bad" : undefined}>{said.detail}</div>}
                {said.answered && <Report text={said.answered} />}
                {!said.asked && !said.detail && !said.answered && <p>No more details.</p>}
              </div>
            ) : said ? (
              <div className="ex-said" data-said>
                <b>{name(state.runs.find((x) => x.id === said.runId)?.memberId ?? r.memberId)} was asked</b>
                <div className="output">{said.asked}</div>
                <b>and answered</b>
                {said.answered ? <Report text={said.answered} bad={said.bad} /> : <p>Nothing yet.</p>}
              </div>
            ) : <p className="hint">Pick a step to see what was asked and what was answered.</p>}
          </td>
        </tr>
      )}
    </>
  );
}
