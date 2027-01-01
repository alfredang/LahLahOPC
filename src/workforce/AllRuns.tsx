// Agentic Workflows ▸ Execution (spec section 39): the runs of every job, of Agent onboarding and of Ontology re-training in one table, the newest first.
import { Search, X } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { readReport } from "../../shared/workforce/telling";
import type { Run } from "../../shared/workforce/types";
import { isOnboarding } from "../../shared/workforce/onboarding";
import { RETRAINING_NAME, isRetraining } from "../../shared/workforce/retraining";
import { saysNothing } from "../../shared/workforce/update";
import { startedBy } from "../../shared/workforce/workflow";
import { ExecRow } from "./ExecRow";
import { nameOf, useNow } from "./ui";

type Show = "result" | "all" | "running" | "failed";
const SHOWS: [Show, string][] = [["result", "With a result"], ["all", "All"], ["running", "Running"], ["failed", "Failed"]];
const quiet = (r: Run) => r.status === "succeeded" && saysNothing(readReport(r.output).text);
const showsRun = (r: Run, show: Show) => show === "all" || (show === "result" ? !quiet(r) : r.status === show);

export function AllRuns({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [show, setShow] = useState<Show>("result");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState("");
  const names = new Map(team.members.flatMap((m) => m.schedules).map((s) => [s.id, s.name.trim()]));
  const runs = state.runs.filter((r) => (r.job || isOnboarding(r) || isRetraining(r)) && !r.parentRunId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const time = useNow(runs.some((r) => r.status === "running"));
  const title = (r: Run) => isOnboarding(r) ? "Agent onboarding" : isRetraining(r) ? RETRAINING_NAME : names.get(r.job!) || r.jobName || "Untitled job";
  const agent = (r: Run) => nameOf(team, r.memberId) || "A removed member";
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = runs.filter((r) => showsRun(r, show) && words.every((w) => `${title(r)} ${agent(r)} ${r.output} ${r.error}`.toLowerCase().includes(w)));
  return (
    <div className="wf" data-all-runs>
      <div className="wf-bar ex-bar">
        <div className="pills" role="radiogroup" aria-label="Show">
          {SHOWS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={show === id} data-show={id} onClick={() => setShow(id)}>{label} <span className="count">({runs.filter((r) => showsRun(r, id)).length})</span></button>)}
        </div>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search executions" placeholder="Search executions" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
        </label>
      </div>
      {listed.length === 0 ? <p className="empty">{runs.length === 0 ? "No workflow has run yet." : "No execution matches."}</p> : (
        <div className="ex-wrap">
          <table className="ex-table" aria-label="Executions of all workflows">
            <thead><tr><th>Status</th><th>Workflow</th><th>Start time</th><th>End time</th><th>Duration</th><th>Steps</th></tr></thead>
            <tbody>
              {listed.slice(0, 100).map((r) => <ExecRow key={r.id} state={state} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? "" : r.id)} time={time} title={title(r)} sub={`${agent(r)} · ${isOnboarding(r) ? "Onboarding" : isRetraining(r) ? "Re-training" : startedBy(r)}`} />)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
