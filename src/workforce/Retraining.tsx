// Ontology re-training (spec section 79), the second row of Agentic Workflows: every agent goes through the Company
// Ontology again every month. The row, its page, and the flag an agent carries when it missed it.
import { ArrowLeft, CalendarSync, Check, TriangleAlert } from "lucide-react";
import { Fragment, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { logDay, logTime } from "../../shared/workforce/log";
import { learnedAt } from "../../shared/workforce/onboarding";
import {
  RETRAINING_LABEL, RETRAINING_NAME, beingRetrained, longDay, missedBanner, nextSession, retrainingLine, retrainingNote, retrainingRuns, retrainingState, retrainingSteps, trainees, trainingOf, type RetrainingState,
} from "../../shared/workforce/retraining";
import type { Member, Run, Team } from "../../shared/workforce/types";
import { runsStatus } from "../../shared/workforce/workflow";
import { Avatar } from "./Avatar";
import { ExecRow } from "./ExecRow";
import { StatusPill } from "./Onboarding";
import { Standing } from "./Standing";
import { Seg, Switch, attempt, useNow, useShell } from "./ui";

const STATE_CLASS: Record<Exclude<RetrainingState, "none">, string> = { running: "st-running", missed: "st-failed", due: "st-waiting", trained: "st-completed" };
const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

/** Where the agent stands with the re-training; nothing when there is nothing to say. `flag` leaves out Re-trained, as on the Agents page. */
export function RetrainingPill({ member, team, runs, flag = false }: { member: Member; team: Team; runs: Run[]; flag?: boolean }) {
  const s = retrainingState(member, team, runs, new Date());
  if (s === "none" || (flag && s === "trained")) return null;
  return <span className={`badge ${STATE_CLASS[s]}`} data-retraining={s} title={s === "missed" ? "It has not learned the Company Ontology since the last re-training." : member.trainingNote}>{s === "missed" && <TriangleAlert size={11} aria-hidden="true" />}{s === "trained" && <Check size={11} aria-hidden="true" />}{RETRAINING_LABEL[s]}</span>;
}

/** The red banner at the top of the page of an agent that missed the re-training. */
export function MissedBanner({ member, team, runs, onRetrain }: { member: Member; team: Team; runs: Run[]; onRetrain(): void }) {
  const words = missedBanner(member, team, runs, new Date());
  return words && (
    <div className="wf-bar missed-bar" role="alert" data-missed>
      <p><b>{words[0]}</b> {words[1]}</p>
      <button type="button" className="btn" disabled={!member.enabled} onClick={onRetrain}>Re-train now</button>
    </div>
  );
}

/** In the group Profile of an agent's page, under its onboarding. */
export function RetrainingField({ member, team, runs, onRetrain }: { member: Member; team: Team; runs: Run[]; onRetrain(): void }) {
  return (
    <div className="buttons" data-editor-retraining>
      <button type="button" className="btn" disabled={!member.enabled || beingRetrained(runs, member.id)} title={member.enabled ? "It reads the Company Ontology again, then confirms" : "A stopped agent takes no work"} onClick={onRetrain}>Re-train now</button>
      <RetrainingPill member={member} team={team} runs={runs} />
      <small className="hint" data-retraining-note>{retrainingNote(member, team, new Date())}</small>
    </div>
  );
}

export function RetrainingRow({ team, runs, now, onOpen, onRuns }: { team: Team; runs: Run[]; now: Date; onOpen(): void; onRuns(): void }) {
  return (
    <li className="row member" data-job={RETRAINING_NAME}>
      <span className="avatar"><CalendarSync size={16} /></span>
      <button type="button" className="body" title="Open the workflow" onClick={onOpen}>
        <span className="title">{RETRAINING_NAME}<span className="tag" data-built-in>Built in</span></span>
        <span className="meta"><span data-retraining-line>{retrainingLine(team, runs, now)}</span><span className="clip">Every agent learns the Company Ontology again every month</span></span>
      </button>
      <Standing status={runsStatus(retrainingRuns(runs))} name={RETRAINING_NAME} onOpen={onRuns} />
    </li>
  );
}

export function Retraining({ state, now, start = "workflow", onBack }: { state: WorkforceState; now: Date; start?: "workflow" | "execution"; onBack(): void }) {
  const { team } = state;
  const shell = useShell();
  const [tab, setTab] = useState<"workflow" | "execution">(start);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const agents = trainees(team), training = trainingOf(team), runs = retrainingRuns(state.runs);
  const time = useNow(runs.some((r) => r.status === "running"));
  const ready = agents.filter((m) => m.enabled && !beingRetrained(state.runs, m.id));
  const retrain = async (start: () => Parameters<typeof attempt>[0]) => {
    setError("");
    if (await shell.consent()) await attempt(start(), setError);
  };
  const save = (patch: { on?: boolean; day?: number }) => void attempt(window.workforce.edit({ type: "training.save", ...patch }), setError);
  const name = (id: string) => team.members.find((m) => m.id === id)?.name ?? "Someone who left";
  return (
    <div className="wf" data-workflow={RETRAINING_NAME}>
      <div className="wf-bar">
        <button type="button" className="btn" onClick={onBack}><ArrowLeft size={13} />All workflows</button>
        <h2 className="flow-name">{RETRAINING_NAME}</h2>
        <Seg<"workflow" | "execution"> label="Workflow or its executions" value={tab} options={[["workflow", "Workflow"], ["execution", "Execution"]]} onPick={setTab} />
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {tab === "workflow" ? (
        <>
          <p className="flow-about" data-flow-summary>The company changes, so every agent goes through the Company Ontology again every month. An agent that missed it is flagged on its page.</p>
          <div className="card training-set" data-training>
            <div className="setting"><span>Every month</span><Switch label="Every month" checked={training.on} onChange={(on) => save({ on })} /></div>
            <label className="setting"><span>Day of the month</span>
              <select className="field" aria-label="Day of the month" value={training.day} disabled={!training.on} onChange={(e) => save({ day: Number(e.target.value) })}>
                {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <p className="hint" data-next-session>{training.on ? `Next re-training ${longDay(nextSession(training, now))} at 9:00.` : "Re-training is off."}</p>
          </div>
          <ol className="flow" aria-label="Steps of the workflow">
            {retrainingSteps(team).map((b, i) => (
              <Fragment key={b.title}>
                {i > 0 && <li className="flow-join" aria-hidden="true"><i /></li>}
                <li className="flow-box" data-box={b.title} data-kind="step" data-mark="none">
                  <span className="flow-tag" data-tag>{i === 0 ? "Start" : i === 3 ? "Agent" : "Reads"}</span>
                  <span className="flow-title"><b>{b.title}</b></span>
                  <ul>{b.points.map((p) => <li key={p}>{p}</li>)}</ul>
                </li>
              </Fragment>
            ))}
          </ol>
          <div className="wf-bar flow-bar">
            <h3 className="grow">Agents</h3>
            <span className="hint" data-retraining-line>{retrainingLine(team, state.runs, now)}</span>
            <button type="button" className="btn primary" disabled={ready.length === 0} onClick={() => void retrain(() => window.workforce.retrainAll())}>Re-train all now</button>
          </div>
          {agents.length === 0 ? <p className="empty">No agents yet.</p> : (
            <div className="ex-wrap">
              <table className="ex-table onb-table" aria-label="Agents and their re-training">
                <thead><tr><th>Agent</th><th>Status</th><th>Re-training</th><th>Last learned</th><th>What it said</th><th /></tr></thead>
                <tbody>
                  {agents.map((m) => (
                    <tr key={m.id} data-agent={m.name}>
                      <td><span className="ex-who"><Avatar team={team} member={m} size={20} /><b>{m.name}</b></span><small>{m.role || "No role"}</small></td>
                      <td><StatusPill member={m} /></td>
                      <td><RetrainingPill member={m} team={team} runs={state.runs} /></td>
                      <td>{learnedAt(m) ? longDay(learnedAt(m)!) : "Never"}</td>
                      <td className="onb-note" data-note>{m.trainingNote ?? ""}</td>
                      <td><button type="button" className="btn slim" aria-label={`Re-train ${m.name} now`} disabled={!ready.includes(m)} title={m.enabled ? undefined : "A stopped agent takes no work"} onClick={() => void retrain(() => window.workforce.retrain(m.id))}>Re-train now</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : runs.length === 0 ? <p className="empty">No agent has been re-trained yet. Press “Re-train all now” on the Workflow tab, or wait for the day.</p> : (
        <div className="ex-wrap">
          <table className="ex-table" aria-label="Executions">
            <thead><tr><th>Status</th><th>Execution</th><th>Start time</th><th>End time</th><th>Duration</th><th>Steps</th></tr></thead>
            <tbody>
              {runs.slice(0, 100).map((r) => (
                <ExecRow key={r.id} state={state} run={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? "" : r.id)} time={time}
                  title={`${logDay(r.startedAt, now)}, ${logTime(r.startedAt).slice(0, 5)}`} sub={`${name(r.memberId)} · Re-training`} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
