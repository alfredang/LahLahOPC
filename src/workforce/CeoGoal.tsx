// CEO Goals, under CEO (spec section 36): the company's goals, and for each one a loop in which an agent evaluates and
// plans, the CEO approves, the agent acts and reports, and the CEO reviews. After every round the loop waits for the CEO.
import { ArrowRight, Check, ChevronRight, Trash2, TriangleAlert } from "lucide-react";
import { Fragment, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { GOAL_COMMENT_MAX, goalBoxes, goalsInOrder, loopAgents, loopEnded, loopOf, loopRuns, stateWords, stepWords, waitsForCeo, type GoalAction } from "../../shared/workforce/goalLoop";
import { coordinator, newGoal } from "../../shared/workforce/team";
import { GOAL_NAME_MAX, type Goal, type GoalLoop, type GoalState, type Team } from "../../shared/workforce/types";
import { Avatar } from "./Avatar";
import { GoalPicture } from "./GoalPicture";
import { Markdown } from "./Markdown";
import { attempt, clock, useShell } from "./ui";

const STATE_CLASS: Record<GoalState, string> = { evaluating: "st-running", acting: "st-running", plan: "st-waiting", review: "st-waiting", problem: "st-failed", reached: "st-completed", stopped: "st-stopped" };

export function CeoGoal({ state }: { state: WorkforceState }) {
  const { team } = state;
  const goals = goalsInOrder(team.goals ?? []);
  const [name, setName] = useState("");
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const edit = (op: Parameters<typeof window.workforce.edit>[0]) => attempt(window.workforce.edit(op), setError);
  const add = async () => {
    const goal = { ...newGoal(), name };
    if (name.trim() && (await edit({ type: "goal.save", goal }))) { setName(""); setOpen(goal.id); }
  };
  return (
    <div className="wf goal-page" data-goals>
      <p className="lede">What the company wants to reach. Give a goal to an agent: it evaluates the goal and recommends a plan, you approve, it acts and reports, and you review. After every round it waits for you.</p>
      <span className="secret goal-add">
        <input className="field" aria-label="New goal" placeholder="Add a goal, e.g. Open a second shop by June" maxLength={GOAL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => void add()}>Add goal</button>
      </span>
      {error && <p className="run-error" role="alert">{error}</p>}
      <GoalPicture team={team} goal={goals.find((g) => g.id === open) ?? null} />
      {goals.length === 0 ? <p className="empty">No goals yet. Add the first thing the company should reach.</p> : (
        <ul className="goal-cards">
          {goals.map((g) => <GoalCard key={g.id} goal={g} state={state} open={open === g.id} onToggle={() => setOpen(open === g.id ? "" : g.id)} onEdit={edit} />)}
        </ul>
      )}
    </div>
  );
}

function GoalCard({ goal, state, open, onToggle, onEdit }: { goal: Goal; state: WorkforceState; open: boolean; onToggle(): void; onEdit(op: Parameters<typeof window.workforce.edit>[0]): Promise<unknown> }) {
  const { team } = state;
  const loop = loopOf(team, goal.id);
  const [name, setName] = useState(goal.name);
  const projects = (team.projects ?? []).filter((p) => p.goal === goal.name).length;
  const rename = async () => {
    if (name.trim() === goal.name) return setName(goal.name);
    if (!(await onEdit({ type: "goal.save", goal: { id: goal.id, name } }))) setName(goal.name);
  };
  return (
    <li className={`goal-card${goal.achieved ? " achieved" : ""}${open ? " open" : ""}`} data-goal={goal.name} data-loop-state={loop?.state ?? "none"}>
      <div className="goal-head">
        <input type="checkbox" aria-label={`Reached: ${goal.name}`} title="Reached" checked={goal.achieved === true} onChange={(e) => void onEdit({ type: "goal.achieve", id: goal.id, achieved: e.target.checked })} />
        <input className="field" aria-label="Goal" maxLength={GOAL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
        <span className={`badge ${loop ? STATE_CLASS[loop.state] ?? "" : ""}`} data-goal-state>{stateWords(loop)}</span>
        {projects > 0 && <span className="tag">{projects} {projects === 1 ? "project" : "projects"}</span>}
        <button type="button" className="btn slim" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} the loop of ${goal.name}`} onClick={onToggle}>{open ? "Close" : "Open"}<ChevronRight size={12} className="goal-turn" /></button>
        <button type="button" className="icon" aria-label={`Remove goal: ${goal.name}`} title="Remove the goal and its loop" onClick={() => void onEdit({ type: "goal.delete", id: goal.id })}><Trash2 size={15} /></button>
      </div>
      {open && <Loop goal={goal} loop={loop} team={team} />}
    </li>
  );
}

function Loop({ goal, loop, team }: { goal: Goal; loop: GoalLoop | null; team: Team }) {
  const shell = useShell();
  const agents = loopAgents(team, coordinator(team)?.id);
  const [picked, setPicked] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The loop's own agent once there is a loop; before that the one picked here, the coordinator to begin with.
  const agentId = loop?.agent ?? (agents.some((m) => m.id === picked) ? picked : agents[0]?.id ?? "");
  const agent = team.members.find((m) => m.id === agentId);
  const working = loopRuns(loop), ended = loopEnded(loop), stateNow = loop?.state;
  const said = comment.trim();
  /** `runs` is true for what starts a run: the consent question comes first, as for every task. */
  const act = async (action: GoalAction, runs: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (runs && !(await shell.consent())) return;
      if (await attempt(window.workforce.goal(action), setError)) setComment("");
    } finally {
      setBusy(false);
    }
  };
  const pickAgent = (id: string) => {
    if (loop) void attempt(window.workforce.goal({ type: "agent", goal: goal.id, agent: id }), setError);
    else setPicked(id);
  };
  const steps = [...(loop?.steps ?? [])].reverse();
  return (
    <div className="goal-loop" data-loop>
      <ol className="goal-boxes" aria-label="The loop of this goal">
        {goalBoxes(loop).map((b, i) => (
          <Fragment key={b.title}>
            {i > 0 && <li className="goal-arrow" aria-hidden="true"><ArrowRight size={14} /></li>}
            <li className={`goal-box ${b.mark}`} data-box={b.title} data-mark={b.mark} aria-current={b.mark === "present" ? "step" : undefined}>
              <span className="goal-n">{i + 1}</span>
              <b>{b.title}</b>
              {b.mark === "done" && <i className="goal-mark" title="Done"><Check size={11} strokeWidth={3} /></i>}
              {b.mark === "failed" && <i className="goal-mark" title="Problem"><TriangleAlert size={11} /></i>}
              {b.mark === "present" && <small>{working ? "The agent is on it" : "Waits for you"}</small>}
            </li>
          </Fragment>
        ))}
      </ol>

      <div className="goal-agent">
        <Avatar team={team} member={agent ?? null} size={30} />
        <label>Agent
          <select className="field" aria-label="Agent for this goal" value={agents.some((m) => m.id === agentId) ? agentId : ""} disabled={working || agents.length === 0} onChange={(e) => pickAgent(e.target.value)}>
            {!agents.some((m) => m.id === agentId) && <option value="">{agents.length ? "Choose an active agent" : "No active agent"}</option>}
            {agents.map((m, i) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}{i === 0 && coordinator(team)?.id === m.id ? " (coordinator)" : ""}</option>)}
          </select>
        </label>
        {loop && !agents.some((m) => m.id === loop.agent) && <small className="run-error">Choose an active agent for this goal.</small>}
      </div>

      {(stateNow === "plan" || stateNow === "review") && (
        <label className="stack goal-comment">{stateNow === "plan" ? "Your comment (needed to ask for changes; optional when you approve)" : "Your comment"}
          <textarea className="field" rows={3} maxLength={GOAL_COMMENT_MAX} aria-label="Comment for the agent" placeholder={stateNow === "plan" ? "What to change in the plan, or a note to go with your approval" : "What the agent should do next, or what the new plan must take into account"}
            value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
      )}
      <div className="buttons goal-buttons">
        {ended && <button type="button" className="btn primary" disabled={busy || !agentId} onClick={() => void act({ type: "start", goal: goal.id, agent: agentId }, true)}>{loop ? "Start again" : "Start the loop"}</button>}
        {stateNow === "plan" && <>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void act({ type: "approve", goal: goal.id, comment: said }, true)}>Approve the plan</button>
          <button type="button" className="btn" disabled={busy || !said} title={said ? undefined : "Write a comment first"} onClick={() => void act({ type: "comment", goal: goal.id, text: said }, true)}>Ask for changes</button>
        </>}
        {stateNow === "review" && <>
          <button type="button" className="btn primary" disabled={busy || !said} title={said ? undefined : "Write a comment first"} onClick={() => void act({ type: "comment", goal: goal.id, text: said }, true)}>Continue with my comment</button>
          <button type="button" className="btn" disabled={busy || !said} title={said ? undefined : "Write a comment first"} onClick={() => void act({ type: "replan", goal: goal.id, text: said }, true)}>Ask for a new plan</button>
        </>}
        {stateNow === "problem" && <button type="button" className="btn primary" disabled={busy} onClick={() => void act({ type: "retry", goal: goal.id }, true)}>Try again</button>}
        {waitsForCeo(loop) && <button type="button" className="btn" disabled={busy} onClick={() => void act({ type: "reached", goal: goal.id }, false)}><Check size={13} />Goal reached</button>}
        {loop && !ended && <button type="button" className="btn danger" disabled={busy} onClick={() => void act({ type: "stop", goal: goal.id }, false)}>Stop the goal</button>}
        {working && <span className="goal-wait" role="status">{stateWords(loop)}… You can leave this page; the answer waits here.</span>}
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}

      <h3>Steps</h3>
      {steps.length === 0 ? <p className="empty">{loop ? "No step yet." : "Nothing has happened yet. Start the loop, and the agent's evaluation and plan appear here."}</p> : (
        <ol className="goal-steps" aria-label="Steps, newest first">
          {steps.map((s) => (
            <li key={s.id} className={`goal-step ${s.kind}`} data-step={s.kind}>
              <span className="goal-step-top"><b>{stepWords(s.kind)}</b><small>{clock(s.at)}</small></span>
              {/* A plan and a report are the agent's Markdown; the CEO's words and an error are shown as written. */}
              {s.text.trim() && (s.kind === "plan" || s.kind === "report" ? <div className="output goal-md"><Markdown text={s.text} /></div> : <div className={`output${s.kind === "problem" ? " bad" : ""}`}>{s.text}</div>)}
              {s.run && (s.kind === "plan" || s.kind === "report") && <button type="button" className="link" onClick={() => shell.go("tasks", "log", s.run)}>Open the run in Tasks<ArrowRight size={12} /></button>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
