// Work: choose how the team collaborates and give it something to do.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { coordinator, enabledAgent, newCard } from "../../shared/workforce/team";
import type { Mode } from "../../shared/workforce/types";
import { Board } from "./Board";
import { LiveTeam } from "./LiveTeam";
import { RunView, topRuns } from "./Runs";
import { thisComputer } from "../platform";
import { StartTeam, Seg, attempt, useShell } from "./ui";

const ABOUT: Record<Mode, string> = {
  hub: "The coordinator takes the task and hands parts of it to its reports.",
  kanban: "The task becomes a card. The coordinator triages it and agents pick up their cards.",
  a2a: "You pick the agent. Every agent can message any other.",
};

type View = "live" | "list";
/** The view last picked, kept while the app is open. Kanban opens on its board, the other modes on the live team. */
let lastViews: { team: View; kanban: View } = { team: "live", kanban: "list" };

export function Work({ state }: { state: WorkforceState }) {
  const { team, device } = state;
  const shell = useShell();
  const [text, setText] = useState("");
  const [agent, setAgent] = useState("");
  const [assignee, setAssignee] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [views, setViews] = useState(lastViews);
  const which = team.mode === "kanban" ? "kanban" : "team";
  const view = views[which];
  const pickView = (v: View) => {
    lastViews = { ...views, [which]: v };
    setViews(lastViews);
  };
  const lead = coordinator(team);
  const agents = team.members.filter(enabledAgent);
  const target = team.mode === "a2a" ? agents.find((m) => m.id === agent) ?? lead : lead;

  if (team.members.length === 0) {
    return (
      <div className="wf">
        <div className="card starter">
          <h2>Build your team</h2>
          <p>A team is people and AI agents in an org chart, or AI agents alone. Start with a ready-made company team (a chief of staff leading strategy, market research, product development and customer service), load a sample company to explore, or add your own members and start from scratch.</p>
          <div className="buttons">
            <StartTeam onError={setError} />
            <button className="btn" onClick={() => shell.go("team")}>Add members myself</button>
          </div>
          {error && <p className="run-error" role="alert">{error}</p>}
        </div>
      </div>
    );
  }

  const submit = async () => {
    const task = text.trim();
    if (!task || busy) return;
    setBusy(true);
    try {
      if (team.mode === "kanban") {
        const title = task.split("\n")[0].slice(0, 120);
        const card = newCard({ title, detail: task === title ? "" : task, status: assignee ? "todo" : "triage", assigneeId: assignee || null });
        if (await attempt(window.workforce.edit({ type: "card.save", card }), setError)) {
          setText("");
          if (!device.consent) void shell.consent();
        }
        return;
      }
      if (!target) return setError("Add an agent and switch it on before giving the team a task.");
      if (!(await shell.consent())) return setError("Nothing was sent. Agents wait until you agree.");
      if (await attempt(window.workforce.run(target.id, task), setError)) setText("");
    } finally {
      setBusy(false);
    }
  };

  const latest = topRuns(state.runs).filter((r) => r.origin !== "card").slice(0, 8);
  return (
    <div className="wf work">
      <div className="wf-bar">
        <Seg label="Collaboration mode" value={team.mode} options={[["hub", "Hub & Spoke"], ["kanban", "Kanban"], ["a2a", "A2A"]]}
          onPick={(mode) => void attempt(window.workforce.edit({ type: "settings", patch: { mode } }), setError)} />
        <p>{ABOUT[team.mode]}</p>
        <Seg label="View" value={view} options={[["live", "Live team"], ["list", team.mode === "kanban" ? "Board" : "List"]]} onPick={pickView} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <textarea className="field" rows={2} aria-label="What should the team do?" placeholder="What should the team do?" maxLength={20000} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }} />
        <div className="composer-row">
          {team.mode === "hub" && <span className="to">Goes to <b>{lead?.name ?? "no one yet"}</b></span>}
          {team.mode === "a2a" && (
            <label className="to">Goes to
              <select className="field" aria-label="Agent" value={target?.id ?? ""} onChange={(e) => setAgent(e.target.value)}>
                {agents.length === 0 && <option value="">No agent is switched on</option>}
                {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}
              </select>
            </label>
          )}
          {team.mode === "kanban" && (
            <label className="to">Assign to
              <select className="field" aria-label="Assign to" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Let {lead?.name ?? "the coordinator"} triage it</option>
                {team.members.filter((m) => m.enabled).map((m) => <option key={m.id} value={m.id}>{m.name}{m.kind === "human" ? " (human)" : ""}</option>)}
              </select>
            </label>
          )}
          <span className="problem" role="status">{error}</span>
          <button className="btn primary" disabled={!text.trim() || busy}>{team.mode === "kanban" ? "Add card" : "Send"}</button>
        </div>
      </form>
      {team.mode === "kanban" && !device.runOnThisDevice && <p className="hint">Agents are switched off on {thisComputer}, so cards wait. Turn on “Run agents on {thisComputer}” in Settings.</p>}
      {team.mode === "kanban" && device.runOnThisDevice && !device.consent && (
        <p className="hint">Cards wait until you agree to send tasks to your model provider. <button type="button" className="link" onClick={() => void shell.consent()}>Review and agree</button></p>
      )}
      {view === "live" ? <LiveTeam state={state} /> : team.mode === "kanban" ? <Board state={state} /> : (
        <div className="runs" aria-label="Latest runs">
          {latest.length === 0 && <p className="empty">Nothing has run yet. The answer and every hand-off will show here.</p>}
          {latest.map((r, i) => <RunView key={r.id} run={r} runs={state.runs} team={team} open={i === 0} />)}
        </div>
      )}
    </div>
  );
}
