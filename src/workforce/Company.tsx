// The Company screen: who the company is. Every agent reads this at the start of every task.
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { newGoal } from "../../shared/workforce/team";
import { ABOUT_MAX, GOAL_NAME_MAX, VISION_MAX, type Goal } from "../../shared/workforce/types";
import { attempt } from "./ui";

const same = (a: WorkforceState["team"]["company"], b: WorkforceState["team"]["company"]) =>
  a.name === b.name && a.mission === b.mission && (a.vision ?? "") === (b.vision ?? "") && (a.about ?? "") === (b.about ?? "");

export function Company({ state }: { state: WorkforceState }) {
  const saved = state.team.company;
  const [company, setCompany] = useState(saved);
  const [message, setMessage] = useState("");
  const save = async () => {
    if (same(company, saved)) return;
    if (await attempt(window.workforce.edit({ type: "settings", patch: { company } }), setMessage)) setMessage("Saved. Agents use this from their next task.");
  };
  return (
    <div className="settings" data-company>
      <div className="card">
        <p>Every AI agent reads this before each task, so its plans, research, products and replies fit your business. It is saved as you go, in the team file.</p>
        <label className="stack">Company name<input className="field" maxLength={200} value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">Mission<textarea className="field" rows={3} maxLength={2000} placeholder="What the company does, and for whom."
          value={company.mission} onChange={(e) => setCompany({ ...company, mission: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">Vision<textarea className="field" rows={3} maxLength={VISION_MAX} placeholder="Where the company is going: what you want it to become."
          value={company.vision ?? ""} onChange={(e) => setCompany({ ...company, vision: e.target.value })} onBlur={() => void save()} /></label>
        <Goals state={state} />
        <label className="stack">About the business<textarea className="field" rows={8} maxLength={ABOUT_MAX}
          placeholder="What you sell and to whom, how the business earns, what you are working on now."
          value={company.about ?? ""} onChange={(e) => setCompany({ ...company, about: e.target.value })} onBlur={() => void save()} /></label>
        <p role="status" data-company-message>{message}</p>
      </div>
    </div>
  );
}

/** Company goals (spec section 24): what the company wants to reach. A project says which one it serves. */
function Goals({ state }: { state: WorkforceState }) {
  const goals = state.team.goals ?? [];
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const edit = (op: Parameters<typeof window.workforce.edit>[0]) => attempt(window.workforce.edit(op), setError);
  const add = async () => {
    if (name.trim() && (await edit({ type: "goal.save", goal: { ...newGoal(), name } }))) setName("");
  };
  return (
    <fieldset className="stack goals" data-goals>
      <legend>Goals</legend>
      <small>What the company wants to reach. A project serves one of them, and its agents are told which.</small>
      {goals.length > 0 && <ul className="goal-list">{goals.map((g) => <GoalRow key={g.id} goal={g} projects={(state.team.projects ?? []).filter((p) => p.goal === g.name).length} onEdit={edit} />)}</ul>}
      <span className="secret">
        <input className="field" aria-label="New goal" placeholder="Add a goal, e.g. Open a second shop" maxLength={GOAL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        <button type="button" className="btn" disabled={!name.trim()} onClick={() => void add()}>Add goal</button>
      </span>
      {error && <p className="run-error" role="alert">{error}</p>}
    </fieldset>
  );
}

function GoalRow({ goal, projects, onEdit }: { goal: Goal; projects: number; onEdit(op: Parameters<typeof window.workforce.edit>[0]): Promise<unknown> }) {
  const [name, setName] = useState(goal.name);
  const rename = async () => {
    if (name.trim() === goal.name) return setName(goal.name);
    if (!(await onEdit({ type: "goal.save", goal: { id: goal.id, name } }))) setName(goal.name);
  };
  return (
    <li data-goal={goal.name} className={goal.achieved ? "achieved" : undefined}>
      <input type="checkbox" aria-label={`Achieved: ${goal.name}`} title="Achieved" checked={goal.achieved === true} onChange={(e) => void onEdit({ type: "goal.achieve", id: goal.id, achieved: e.target.checked })} />
      <input className="field" aria-label="Goal" maxLength={GOAL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
      {projects > 0 && <span className="tag">{projects} {projects === 1 ? "project" : "projects"}</span>}
      <button type="button" className="icon" aria-label={`Remove goal: ${goal.name}`} title="Remove" onClick={() => void onEdit({ type: "goal.delete", id: goal.id })}><Trash2 size={15} /></button>
    </li>
  );
}
