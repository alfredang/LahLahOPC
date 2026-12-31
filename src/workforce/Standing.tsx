// How the newest execution of a workflow went, and its last ones as marks (spec section 47). A press opens the executions.
import { duration, seconds } from "../../shared/workforce/live";
import { JOB_STATE, type JobState, type jobStatus } from "../../shared/workforce/workflow";
import { when } from "./ExecRow";

const look = (s: JobState) => (s === "never" || s === "earlier" ? "stopped" : s);

/** `lastRunAt` is for a job whose executions are no longer kept. */
export function Standing({ status, lastRunAt, name, onOpen }: { status: ReturnType<typeof jobStatus>; lastRunAt?: string | null; name: string; onOpen(): void }) {
  const { state, marks, error } = status;
  const now = new Date(), at = marks[0]?.at ?? lastRunAt;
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
