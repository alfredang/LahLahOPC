// The executions of one task, under its row on Work ▸ Tasks (spec section 31): the same table as a workflow's
// Execution tab, with the steps of an open row as boxes.
import { Square } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { taskRuns } from "../../shared/workforce/given";
import { logDay, logTime } from "../../shared/workforce/log";
import { ExecRow } from "./ExecRow";
import { attempt, useNow } from "./ui";

export function TaskExecutions({ state, itemId, title }: { state: WorkforceState; itemId: string; title: string }) {
  const runs = taskRuns(state.runs, itemId);
  const [open, setOpen] = useState(runs.length === 1 ? runs[0].id : "");
  const [problem, setProblem] = useState("");
  const time = useNow(runs.some((r) => r.status === "running"));
  const now = new Date();
  if (runs.length === 0) return <p className="empty" data-no-executions>This task has not been run yet. Assign it to a team or an agent to start it.</p>;
  return (
    <>
      {problem && <p className="run-error" role="alert">{problem}</p>}
      <div className="ex-wrap">
        <table className="ex-table" aria-label={`Executions of ${title}`}>
          <thead><tr><th>Status</th><th>Execution</th><th>Start time</th><th>End time</th><th>Duration</th><th>Steps</th></tr></thead>
          <tbody>
            {runs.slice(0, 50).map((r) => (
              <ExecRow key={r.id} state={state} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? "" : r.id)} time={time}
                title={`${logDay(r.startedAt, now)}, ${logTime(r.startedAt).slice(0, 5)}`}
                extra={r.status === "running" && <button type="button" className="btn slim ex-stop" aria-label="Stop this execution" onClick={() => void attempt(window.workforce.stopRun(r.id), setProblem)}><Square size={11} />Stop</button>} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
