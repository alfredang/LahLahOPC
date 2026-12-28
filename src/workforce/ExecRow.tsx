// One task of the execution table (spec section 22): its row, and under it, when open, its steps as boxes joined by
// arrows. Tasks ▸ Execution and the Execution tab of a workflow (section 27) both list their runs with it.
import { ArrowRight, Check, Circle, Ellipsis, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { bossOf, duration, seconds } from "../../shared/workforce/live";
import { assignedTo, endOf, isPersonal, logDay, logTime } from "../../shared/workforce/log";
import { EXEC_STATUS, STEP_STATE, execStatus, execSteps, stepLine, type ExecStep } from "../../shared/workforce/steps";
import type { Run } from "../../shared/workforce/types";
import { Avatar } from "./Avatar";
import { nameOf } from "./ui";

const OUTSIDE: Partial<Record<Run["origin"], string>> = { schedule: "Schedule", webhook: "Webhook", card: "Board" };
export const firstWords = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 48).trimEnd()}…` : t; };
/** 09:02, with the day when it is not today. */
export const when = (at: string, now: Date) => { const day = logDay(at, now); return `${day === "Today" ? "" : `${day === "Yesterday" ? day : day.replace(` ${now.getFullYear()}`, "")} `}${logTime(at).slice(0, 5)}`; };
const stateIcon = (s: ExecStep) => (s.state === "done" ? <Check size={11} strokeWidth={4} /> : s.state === "failed" ? <X size={11} strokeWidth={4} /> : s.state === "running" ? <Ellipsis size={12} strokeWidth={3.5} /> : <Circle size={13} strokeDasharray="2 2.5" />);

/** `title` and `sub` say what the row is; left out, they are the task and who it was assigned to. `extra` goes after the pill. */
export function ExecRow({ state, run: r, open, onToggle, time, title, sub, extra }: { state: WorkforceState; run: Run; open: boolean; onToggle(): void; time: number; title?: string; sub?: string; extra?: ReactNode }) {
  const { team } = state;
  /** The box picked: what that agent was asked and answered. */
  const [box, setBox] = useState("");
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const now = new Date();
  const status = execStatus(r);
  const end = endOf(r, state.runs);
  const steps = execSteps(state.runs, r, bossOf(team.members, r), name);
  const who = team.members.find((m) => m.id === r.memberId);
  const by = (s: ExecStep) => (s.memberId ? name(s.memberId) : OUTSIDE[r.origin] ?? "You");
  const said = open ? steps.find((s) => s.key === box) : undefined;
  return (
    <>
      <tr className={`ex-task ${status}${open ? " open" : ""}`} data-task={r.id} data-status={status}>
        <td><span className={`badge st-${status}`} data-pill>{EXEC_STATUS[status]}</span>{extra}</td>
        <td className="ex-what">
          <button type="button" className="ex-open" aria-expanded={open} title={open ? "Hide the steps" : "Show the steps"} onClick={onToggle}>
            <span><b className="clip">{title ?? (firstWords(r.input) || "Untitled task")}</b>
              <small className="ex-who"><Avatar team={team} member={who} size={18} /><span className="clip" data-who>{sub ?? `${assignedTo(team, r)}${who && assignedTo(team, r) !== who.name ? ` · ${who.name}` : ""}`}</span></small></span>
          </button>
        </td>
        <td data-started>{when(r.startedAt, now)}</td>
        <td data-ended>{end ? when(end, now) : isPersonal(r) ? `Waiting for ${name(r.memberId)}` : "…"}</td>
        <td data-duration>{duration(seconds(r.startedAt, end ?? time))}</td>
        <td className="ex-progress">
          <span className="ex-marks" aria-hidden="true">{steps.map((s) => <i key={s.key} className={s.state} />)}</span>
          <small data-step-line className={steps.some((s) => s.state === "failed") ? "bad" : undefined}>{stepLine(steps)}</small>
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
                    <span className="ex-top"><span className="ex-n">{s.n}</span><span className="ex-state"><i>{stateIcon(s)}</i>{STEP_STATE[s.state]}</span></span>
                    <b>{s.title}</b>
                    <span className="ex-by"><Avatar team={team} member={s.memberId ? team.members.find((m) => m.id === s.memberId) : null} size={20} /><span className="clip">{by(s)}</span></span>
                    {s.at && <time dateTime={s.at}>{logTime(s.at)}</time>}
                    <small className={s.bad ? "bad" : undefined}>{s.detail}</small>
                  </button>
                </li>
              ))}
            </ol>
            {said ? (
              <div className="ex-said" data-said>
                <b>{name(state.runs.find((x) => x.id === said.runId)?.memberId ?? r.memberId)} was asked</b>
                <div className="output">{said.asked}</div>
                <b>and answered</b>
                {said.answered ? <div className={`output${said.bad ? " bad" : ""}`}>{said.answered}</div> : <p>Nothing yet.</p>}
              </div>
            ) : <p className="hint">Pick a step to see what was asked and what was answered.</p>}
          </td>
        </tr>
      )}
    </>
  );
}
