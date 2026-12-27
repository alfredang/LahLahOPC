// Tasks: the to-dos (shown by App), and the team at work: choose how it collaborates, give it something to do,
// watch it, and look back at every task.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { EVERYONE, allCrews, routeTask } from "../../shared/workforce/teams";
import type { Mode } from "../../shared/workforce/types";
import { Board } from "./Board";
import { Execution } from "./Execution";
import { LiveTeam } from "./LiveTeam";
import { History } from "./Runs";
import { thisComputer } from "../platform";
import { STRUCTURES, StartTeam, Seg, attempt, useShell } from "./ui";

const ABOUT: Record<Mode, string> = {
  hub: "The coordinator takes the task and hands parts of it to its reports.",
  kanban: "The task becomes a card. The coordinator triages it and agents pick up their cards.",
  a2a: "You pick the agent. Every agent can message any other.",
};
const ABOUT_TEAM: Record<Mode, string> = {
  hub: "The team's lead takes the task and hands parts of it to the team.",
  kanban: "The task becomes a card. The team's lead assigns it, and agents pick up their cards.",
  a2a: "The lead, or the agent you pick, takes it. The team's members message each other.",
};

export const TASKS_VIEWS = [["todo", "To-do"], ["live", "Live team"], ["board", "Board"], ["log", "Execution"], ["history", "History"]] as const;
export type TasksView = (typeof TASKS_VIEWS)[number][0];
/** The switch at the top right of the page, on every view. The board is always there: any task can go on it. */
export function ViewSwitch({ view, onView }: { view: TasksView; onView(v: TasksView): void }) {
  return <Seg label="View" value={view} options={TASKS_VIEWS as unknown as [TasksView, string][]} onPick={onView} />;
}

/** Shown on Tasks until there is a team. */
export function BuildTeam() {
  const shell = useShell();
  const [error, setError] = useState("");
  return (
    <div className="card starter">
      <h2>Build your team</h2>
      <p>A team is people and AI agents in an org chart, or AI agents alone. Start with a ready-made company team (a chief of staff leading strategy, market research, product development and customer service), load a sample company to explore (Kopi Kakis, a coffee brand, or Drama Mama, a micro drama studio), or add your own members and start from scratch.</p>
      <div className="buttons">
        <StartTeam onError={setError} />
        <button className="btn" onClick={() => shell.go("agent")}>Add members myself</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
    </div>
  );
}

/** Every view but To-do, which App shows with the planner's list. `run` is a task to open on. */
export function Tasks({ state, view, run, onView }: { state: WorkforceState; view: TasksView; run: string | null; onView(v: TasksView, run?: string | null): void }) {
  const { team, device } = state;
  const shell = useShell();
  const [text, setText] = useState("");
  const [teamId, setTeamId] = useState(EVERYONE);
  /** A structure and a member picked for this task alone. */
  const [picked, setPicked] = useState<{ mode?: Mode; memberId?: string }>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (team.members.length === 0) return <div className="wf"><BuildTeam /></div>;

  const crews = allCrews(team);
  const task = { teamId, ...picked };
  const { crew, mode, board, to } = routeTask(team, task);
  const people = crew.id !== EVERYONE && !crew.lead;
  const choices = crew.members.filter((m) => (m.enabled && (board || m.kind === "agent")) || m.id === to?.id);
  /** Kanban opens the board; another structure leaves it. */
  const pickMode = (next: Mode) => {
    setPicked({ mode: next });
    if (next === "kanban") onView("board");
    else if (view === "board") onView("live");
  };

  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      if (!board && to && !(await shell.consent())) return setError("Nothing was sent. Agents wait until you agree.");
      if ((await attempt(window.workforce.giveTask({ ...task, text }), setError)) === undefined) return;
      setText("");
      setPicked({});
      onView(board ? "board" : "live");
      if (board && !people && !device.consent) void shell.consent();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wf">
      <div className="wf-bar">
        <Seg label="Structure" value={mode} options={STRUCTURES} onPick={pickMode} />
        {mode !== crew.mode && <button type="button" className="btn slim" onClick={() => void attempt(window.workforce.edit({ type: "teams.set", id: crew.id, patch: { mode } }), setError)}>Make this the team's default</button>}
        <p>{people ? "No AI agent is on this team, so its tasks go on the board." : (crew.id === EVERYONE ? ABOUT : ABOUT_TEAM)[mode]}{mode !== crew.mode && " For this task only."}</p>
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <textarea className="field" rows={2} aria-label="What should the team do?" placeholder="What should the team do?" maxLength={20000} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }} />
        <div className="composer-row">
          <label className="to">Assign to
            <select className="field" aria-label="Assign to" value={crew.id} onChange={(e) => { setTeamId(e.target.value); setPicked({}); }}>
              {crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          {!board && mode === "hub" ? <span className="to">Goes to <b>{to?.name ?? "no one yet"}</b></span> : (
            <label className="to">Goes to
              <select className="field" aria-label={board ? "Member" : "Agent"} value={to?.id ?? ""} onChange={(e) => setPicked({ ...picked, memberId: e.target.value || undefined })}>
                {board && !people && <option value="">Let {crew.lead?.name ?? "the coordinator"} assign it</option>}
                {!board && !to && <option value="">No agent is switched on</option>}
                {choices.map((m) => <option key={m.id} value={m.id}>{m.name}{m.kind === "human" ? " (human)" : ""}{m.role ? `, ${m.role}` : ""}</option>)}
              </select>
            </label>
          )}
          <span className="problem" role="status">{error}</span>
          <button className="btn primary" disabled={!text.trim() || busy}>{board ? "Add card" : "Send"}</button>
        </div>
      </form>
      {board && !people && !device.runOnThisDevice && <p className="hint">Agents are switched off on {thisComputer}, so cards wait. Turn on “Run agents on {thisComputer}” in Settings.</p>}
      {board && !people && device.runOnThisDevice && !device.consent && (
        <p className="hint">Cards wait until you agree to send tasks to your model provider. <button type="button" className="link" onClick={() => void shell.consent()}>Review and agree</button></p>
      )}
      {view === "live" ? <LiveTeam key={run ?? ""} state={state} show={run} /> : view === "board" ? <Board state={state} />
        : view === "log" ? <Execution key={run ?? ""} state={state} pick={run} />
        : <History state={state} onShow={(id, on) => onView(on, id)} />}
    </div>
  );
}
