// Run history, a view of the Tasks page: each task with the flow through the team, the answer, and every step under it.
import { ArrowRightLeft, Flag, Play, ScrollText, SquareKanban, StickyNote, Wrench } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { runTree } from "../../shared/workforce/live";
import { LOOKING_BACK, allTasks, assignedTo, endOf, isPersonal, runTimes } from "../../shared/workforce/log";
import { isReview, isTidy, type Run, type RunStep } from "../../shared/workforce/types";
import { thisComputer } from "../platform";
import { Flow } from "./Flow";
import { taskLine } from "../../shared/workforce/a2a";
import { attempt, nameOf, reportProblem, useNow } from "./ui";

const ORIGIN: Record<string, string> = { chat: "Chat", task: "Task", schedule: "Schedule", jobnow: "Run now", webhook: "Webhook", card: "Board card", delegate: "Hand-off", message: "Message", a2a: "Another A2A agent", telegram: "Telegram", whatsapp: "WhatsApp", discord: "Discord", slack: "Slack", matrix: "Matrix", mattermost: "Mattermost", signal: "Signal", review: "Looking back", tidy: "Memory tidy", onboarding: "Onboarding", retraining: "Re-training" };
const STATUS = { running: "Running", succeeded: "Done", failed: "Failed" } as const;
const stepIcon = (s: RunStep) => (s.kind === "handoff" ? <ArrowRightLeft size={13} /> : s.kind === "tool" ? <Wrench size={13} /> : <StickyNote size={13} />);

const steps = (run: Run, name: (id: string) => string) => run.steps.length > 0 && (
  <ol className="steps" aria-label={`Steps of ${name(run.memberId)}`}>
    {run.steps.map((s, i) => (
      <li key={i} className={s.kind}>
        {stepIcon(s)}
        <span><b>{s.title}</b>{s.detail && <span className="step-detail">{s.detail}</span>}</span>
      </li>
    ))}
  </ol>
);

/** The steps of a run as the app recorded them, with the runs it started nested inside. */
function Detail({ run, runs, now, name }: { run: Run; runs: Run[]; now: number; name(id: string): string }) {
  const children = runs.filter((r) => r.parentRunId === run.id && !isReview(r)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return (
    <>
      <p className="run-task">{run.input}</p>
      {steps(run, name)}
      {children.length > 0 && (
        <div className="children" aria-label={`Runs started by ${name(run.memberId)}`}>
          {children.map((c) => (
            <details key={c.id} className={`run ${c.status}`} open data-run={c.id} data-origin={c.origin}>
              <summary>
                <span className={`badge ${c.status}`}>{STATUS[c.status]}</span>
                <b>{name(c.memberId)}</b>
                <span className="clip run-input">{c.input}</span>
                <span className="run-meta">{ORIGIN[c.origin] ?? c.origin}</span>
                <span className="run-meta run-times">{runTimes(c, endOf(c, runs), now)}</span>
              </summary>
              <div className="run-body">
                {taskLine(c) && <p className="run-meta" data-a2a-task>{taskLine(c)}</p>}
                <Detail run={c} runs={runs} now={now} name={name} />
                {c.error && <p className="run-error">{c.error}</p>}
                {c.output && <div className="output" data-output>{c.output}</div>}
              </div>
            </details>
          ))}
        </div>
      )}
    </>
  );
}

/** An agent looking back at a task (spec section 17): shown under the task, folded, and never as a task of its own. */
function LookBacks({ top, runs, now, name }: { top: Run; runs: Run[]; now: number; name(id: string): string }) {
  const ids = new Set(runTree(runs, top).map((r) => r.id));
  const looks = runs.filter((r) => isReview(r) && r.parentRunId !== null && ids.has(r.parentRunId)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (!looks.length) return null;
  return (
    <div className="children" aria-label="Looking back">
      {looks.map((c) => (
        <details key={c.id} className={`run ${c.status}`} data-run={c.id} data-origin={c.origin}>
          <summary>
            <span className={`badge ${c.status}`}>{STATUS[c.status]}</span>
            <b>{name(c.memberId)}</b>
            <span className="clip run-input">{LOOKING_BACK}</span>
            <span className="run-meta">{ORIGIN[c.origin]}</span>
            <span className="run-meta run-times">{runTimes(c, endOf(c, runs), now)}</span>
          </summary>
          <div className="run-body">
            <p className="hint">After the task, {name(c.memberId)} looked back at it to improve its own memory and skills. This is not a task of yours.</p>
            {steps(c, name)}
            {c.error && <p className="run-error">{c.error}</p>}
            {c.output && <div className="output" data-output>{c.output}</div>}
          </div>
        </details>
      ))}
    </div>
  );
}

/** Who a task was given to, when it started and ended, and how long it took. */
export function TaskFacts({ run, state, now }: { run: Run; state: WorkforceState; now: number }) {
  const who = assignedTo(state.team, run);
  return <span className="run-meta run-times" data-facts>Assigned to <b>{who}</b> · {runTimes(run, endOf(run, state.runs), now, isPersonal(run) ? `Waiting for ${who}` : undefined)}</span>;
}
export const statusOf = (run: Run) => (run.status === "running" && isPersonal(run) ? "Waiting" : STATUS[run.status]);

function RunView({ run, state, open, onShow }: { run: Run; state: WorkforceState; open: boolean; onShow(id: string, on: "live" | "log" | "board"): void }) {
  const [shown, setShown] = useState(open);
  const name = (id: string) => nameOf(state.team, id) || "A removed member";
  const now = useNow(run.status === "running");
  return (
    <details className={`run ${run.status}`} open={shown} onToggle={(e) => { if (e.target === e.currentTarget) setShown(e.currentTarget.open); }} data-run={run.id}>
      <summary>
        <span className={`badge ${run.status}`}>{statusOf(run)}</span>
        <b>{name(run.memberId)}</b>
        <span className="clip run-input">{run.input}</span>
        <span className="run-meta">{ORIGIN[run.origin] ?? run.origin}</span>
        <TaskFacts run={run} state={state} now={now} />
      </summary>
      {shown && (
        <div className="run-body">
          {isPersonal(run) ? <p className="run-task">{run.input}</p> : <Flow state={state} top={run} now={now} />}
          {taskLine(run) && <p className="run-meta" data-a2a-task>{taskLine(run)}</p>}
          {run.error && <p className="run-error" role="alert">{run.error}</p>}
          {run.output && <div className="output" data-output>{run.output}</div>}
          <div className="buttons">
            {isPersonal(run) ? <button type="button" className="btn" onClick={() => onShow(run.id, "board")}><SquareKanban size={13} />Show the board</button>
              : <button type="button" className="btn" onClick={() => onShow(run.id, "live")}><Play size={13} />Show on the live team</button>}
            <button type="button" className="btn" onClick={() => onShow(run.id, "log")}><ScrollText size={13} />Show its log</button>
            {run.output && !isPersonal(run) && <button type="button" className="link" onClick={() => reportProblem(run.id)}><Flag size={12} />Report a problem with this answer</button>}
          </div>
          {!isPersonal(run) && <LookBacks top={run} runs={state.runs} now={now} name={name} />}
          {!isPersonal(run) && <details className="raw">
            <summary>Every step in detail</summary>
            <div className="run-body"><Detail run={run} runs={state.runs} now={now} name={name} /></div>
          </details>}
        </div>
      )}
    </details>
  );
}

/** The daily tidy of a memory is not a task (spec section 67): it is left out, as a look back is. */
export const topRuns = (runs: Run[]) => runs.filter((r) => !isTidy(r) && (!r.parentRunId || !runs.some((p) => p.id === r.parentRunId)));

export function History({ state, onShow }: { state: WorkforceState; onShow(id: string, on: "live" | "log" | "board"): void }) {
  const [error, setError] = useState("");
  const top = topRuns(allTasks(state.team, state.runs));
  return (
    <>
      <div className="wf-bar">
        <p>{top.length ? `The last ${top.length === 1 ? "task" : `${top.length} tasks`} on ${thisComputer}. History stays on this device.` : "Nothing has run yet. Give the team a task above, and every hand-off and answer will show here."}</p>
        {state.runs.length > 0 && <button className="btn" title="The files in the log folder of Execution stay" onClick={() => void attempt(window.workforce.clearRuns(), setError)}>Clear history</button>}
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      <div className="runs" aria-label="History">{top.map((r, i) => <RunView key={r.id} run={r} state={state} open={i === 0} onShow={onShow} />)}</div>
    </>
  );
}
