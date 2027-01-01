// Agent onboarding (spec section 29), the first row of Agentic Workflows: what every agent reads before it works,
// where each agent stands, and the onboarding runs.
import { isOutside } from "../../shared/workforce/team";
import { ArrowLeft, Check, GraduationCap } from "lucide-react";
import { Fragment, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { logDay, logTime } from "../../shared/workforce/log";
import { ONBOARDING_LABEL, isOnboarding, onboardedLine, onboardingRuns, onboardingState, onboardingSteps, statusName, type OnboardingState } from "../../shared/workforce/onboarding";
import type { Member, Run, Team } from "../../shared/workforce/types";
import { runsStatus } from "../../shared/workforce/workflow";
import { Avatar } from "./Avatar";
import { ExecRow } from "./ExecRow";
import { Standing } from "./Standing";
import { Seg, attempt, clock, useNow, useShell } from "./ui";

export const beingOnboarded = (runs: Run[], memberId: string) => runs.some((r) => isOnboarding(r) && r.memberId === memberId && r.status === "running");
const STATE_CLASS: Record<OnboardingState, string> = { none: "", running: "st-running", confirmed: "st-completed", stale: "st-waiting" };

/** Active (green) or Stopped (red), from `enabled`. */
export function StatusPill({ member }: { member: Member }) {
  return <span className={`badge ${member.enabled ? "st-completed" : "st-failed"}`} data-status>{statusName(member)}</span>;
}
/** Where the agent stands with its onboarding, shown beside the status. */
export function OnboardingPill({ member, team, runs }: { member: Member; team: Team; runs: Run[] }) {
  const s = onboardingState(member, team, beingOnboarded(runs, member.id));
  return <span className={`badge ${STATE_CLASS[s]}`} data-onboarding={s} title={s === "stale" ? "A page of the Company Ontology changed after it confirmed. Onboard it again." : member.onboardingNote}>{s === "confirmed" && <Check size={11} aria-hidden="true" />}{ONBOARDING_LABEL[s]}</span>;
}

/** The row in the list of workflows: built in, so every company has it. */
export function OnboardingRow({ team, runs, onOpen, onRuns }: { team: Team; runs: Run[]; onOpen(): void; onRuns(): void }) {
  return (
    <li className="row member" data-job="Agent onboarding">
      <span className="avatar"><GraduationCap size={16} /></span>
      <button type="button" className="body" title="Open the workflow" onClick={onOpen}>
        <span className="title">Agent onboarding<span className="tag" data-built-in>Built in</span></span>
        <span className="meta"><span data-onboarding-count>{onboardedLine(team)}</span><span className="clip">Every agent reads the company before it works</span></span>
      </button>
      <Standing status={runsStatus(onboardingRuns(runs))} name="Agent onboarding" onOpen={onRuns} />
    </li>
  );
}

export function Onboarding({ state, start = "workflow", onBack }: { state: WorkforceState; start?: "workflow" | "execution"; onBack(): void }) {
  const { team } = state;
  const shell = useShell();
  const [tab, setTab] = useState<"workflow" | "execution">(start);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const agents = team.members.filter((m) => m.kind === "agent" && !isOutside(m));
  const runs = onboardingRuns(state.runs);
  const time = useNow(runs.some((r) => r.status === "running"));
  const stateOf = (m: Member) => onboardingState(m, team, beingOnboarded(state.runs, m.id));
  const owed = agents.filter((m) => m.enabled && (stateOf(m) === "none" || stateOf(m) === "stale"));
  const onboard = async (members: Member[]) => {
    setError("");
    if (!(await shell.consent())) return;
    for (const m of members) await attempt(window.workforce.onboard(m.id), setError);
  };
  const now = new Date();
  const name = (id: string) => team.members.find((m) => m.id === id)?.name ?? "Someone who left";
  return (
    <div className="wf" data-workflow="Agent onboarding">
      <div className="wf-bar">
        <button type="button" className="btn" onClick={onBack}><ArrowLeft size={13} />All workflows</button>
        <h2 className="flow-name">Agent onboarding</h2>
        <Seg<"workflow" | "execution"> label="Workflow or its executions" value={tab} options={[["workflow", "Workflow"], ["execution", "Execution"]]} onPick={setTab} />
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {tab === "workflow" ? (
        <>
          <p className="flow-about" data-flow-summary>An agent is taken on like a member of staff: it reads the company, then confirms what it will do and gets the badge Onboarded. Onboard it again when the pages change.</p>
          <ol className="flow" aria-label="Steps of the workflow">
            {onboardingSteps(team).map((b, i) => (
              <Fragment key={b.title}>
                {i > 0 && <li className="flow-join" aria-hidden="true"><i /></li>}
                <li className="flow-box" data-box={b.title} data-kind="step" data-mark="none">
                  <span className="flow-tag" data-tag>{i === 4 ? "Agent" : "Reads"}</span>
                  <span className="flow-title"><b>{b.title}</b></span>
                  <ul>{b.points.map((p) => <li key={p}>{p}</li>)}</ul>
                </li>
              </Fragment>
            ))}
          </ol>
          <div className="wf-bar flow-bar">
            <h3 className="grow">Agents</h3>
            <button type="button" className="btn primary" disabled={owed.length === 0} onClick={() => void onboard(owed)}>{owed.length ? `Onboard all that are owed (${owed.length})` : "No agent is owed"}</button>
          </div>
          {agents.length === 0 ? <p className="empty">No agents yet.</p> : (
            <div className="ex-wrap">
              <table className="ex-table onb-table" aria-label="Agents and their onboarding">
                <thead><tr><th>Agent</th><th>Status</th><th>Onboarding</th><th>Onboarded on</th><th>What it said</th><th /></tr></thead>
                <tbody>
                  {agents.map((m) => {
                    const s = stateOf(m);
                    return (
                      <tr key={m.id} data-agent={m.name}>
                        <td><span className="ex-who"><Avatar team={team} member={m} size={20} /><b>{m.name}</b></span><small>{m.role || "No role"}</small></td>
                        <td><StatusPill member={m} /></td>
                        <td><OnboardingPill member={m} team={team} runs={state.runs} /></td>
                        <td>{m.onboardedAt ? clock(m.onboardedAt) : ""}</td>
                        <td className="onb-note" data-note>{m.onboardingNote ?? ""}</td>
                        <td><button type="button" className="btn slim" aria-label={`Onboard ${m.name}`} disabled={!m.enabled || s === "running"} title={m.enabled ? undefined : "A stopped agent takes no work"} onClick={() => void onboard([m])}>{s === "confirmed" || s === "stale" ? <><Check size={11} />Onboard again</> : "Onboard"}</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : runs.length === 0 ? <p className="empty">No agent has been onboarded yet. Press “Onboard” on the Workflow tab.</p> : (
        <div className="ex-wrap">
          <table className="ex-table" aria-label="Executions">
            <thead><tr><th>Status</th><th>Execution</th><th>Start time</th><th>End time</th><th>Duration</th><th>Steps</th></tr></thead>
            <tbody>
              {runs.slice(0, 100).map((r) => (
                <ExecRow key={r.id} state={state} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? "" : r.id)} time={time}
                  title={`${logDay(r.startedAt, now)}, ${logTime(r.startedAt).slice(0, 5)}`} sub={`${name(r.memberId)} · Onboarding`} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
