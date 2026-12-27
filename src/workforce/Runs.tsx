// Run history: each run with its steps, and the runs it handed off to nested under it.
import { ArrowRightLeft, Flag, StickyNote, Wrench } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { Run, RunStep, Team } from "../../shared/workforce/types";
import { thisComputer } from "../platform";
import { attempt, clock, nameOf, reportProblem } from "./ui";

const ORIGIN: Record<string, string> = { chat: "Chat", task: "Task", schedule: "Schedule", webhook: "Webhook", card: "Board card", delegate: "Hand-off", message: "Message" };
const STATUS = { running: "Running", succeeded: "Done", failed: "Failed" } as const;
const stepIcon = (s: RunStep) => (s.kind === "handoff" ? <ArrowRightLeft size={13} /> : s.kind === "tool" ? <Wrench size={13} /> : <StickyNote size={13} />);

export function RunView({ run, runs, team, open = false }: { run: Run; runs: Run[]; team: Team; open?: boolean }) {
  const children = runs.filter((r) => r.parentRunId === run.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const who = nameOf(team, run.memberId) || "A removed member";
  return (
    <details className={`run ${run.status}`} open={open || undefined} data-run={run.id}>
      <summary>
        <span className={`badge ${run.status}`}>{STATUS[run.status]}</span>
        <b>{who}</b>
        <span className="clip run-input">{run.input}</span>
        <span className="run-meta">{ORIGIN[run.origin] ?? run.origin} · {clock(run.startedAt)}</span>
      </summary>
      <div className="run-body">
        <p className="run-task">{run.input}</p>
        {run.steps.length > 0 && (
          <ol className="steps" aria-label={`Steps of ${who}`}>
            {run.steps.map((s, i) => (
              <li key={i} className={s.kind}>
                {stepIcon(s)}
                <span><b>{s.title}</b>{s.detail && <span className="step-detail">{s.detail}</span>}</span>
              </li>
            ))}
          </ol>
        )}
        {children.length > 0 && (
          <div className="children" aria-label={`Runs started by ${who}`}>
            {children.map((c) => <RunView key={c.id} run={c} runs={runs} team={team} open={open} />)}
          </div>
        )}
        {run.status === "running" && <p className="run-wait">Working…</p>}
        {run.error && <p className="run-error" role="alert">{run.error}</p>}
        {run.output && <div className="output" data-output>{run.output}</div>}
        {run.output && (
          <button type="button" className="link" onClick={() => reportProblem(run.id)}><Flag size={12} />Report a problem with this answer</button>
        )}
      </div>
    </details>
  );
}

export const topRuns = (runs: Run[]) => runs.filter((r) => !r.parentRunId || !runs.some((p) => p.id === r.parentRunId));

export function Runs({ state }: { state: WorkforceState }) {
  const [error, setError] = useState("");
  const top = topRuns(state.runs);
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>{top.length ? `The last ${top.length === 1 ? "run" : `${top.length} runs`} on ${thisComputer}. History stays on this device.` : "No runs yet. Give the team a task on the Work screen."}</p>
        {top.length > 0 && <button className="btn" onClick={() => void attempt(window.workforce.clearRuns(), setError)}>Clear history</button>}
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      <div className="runs">{top.map((r, i) => <RunView key={r.id} run={r} runs={state.runs} team={state.team} open={i === 0} />)}</div>
    </div>
  );
}
