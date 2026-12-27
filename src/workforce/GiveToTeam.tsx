// On a to-do's row: give it to a team or one agent, then how far they are. The person ticks the to-do off, not the app.
import { Bot } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { givenState } from "../../shared/workforce/given";
import { routeTask } from "../../shared/workforce/teams";
import { AssignOptions, assignee, attempt, useShell } from "./ui";

export function GiveToTeam({ itemId, title, state, onError }: { itemId: string; title: string; state: WorkforceState; onError(message: string): void }) {
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const { team, runs, device } = state;
  const given = givenState(itemId, { team, runs });
  const give = async (value: string) => {
    const to = assignee(value);
    setBusy(true);
    try {
      const route = "agentId" in to ? null : routeTask(team, to), board = route?.board === true;
      if (!board && (!route || route.to) && !(await shell.consent())) return onError("Nothing was sent. Agents wait until you agree.");
      const given = await attempt(window.workforce.giveTask({ itemId, ...to }), (m) => m && onError(m));
      if (given !== undefined && board && route?.to?.kind !== "human" && !device.consent) void shell.consent();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {given && (
        <button type="button" className={`given ${given.kind}`} data-given={given.kind} aria-label={`${given.text}: ${title}`}
          title={given.runId ? "Show its log" : "Show the board"} onClick={() => given.runId ? shell.go("tasks", "log", given.runId) : shell.go("tasks", "board")}>
          <Bot size={13} /><span className="clip">{given.text}</span>
        </button>
      )}
      {(!given || given.kind === "failed") && (
        <select className="field pick give" aria-label={`Assign to a team or an agent: ${title}`} disabled={busy} value="" onChange={(e) => void give(e.target.value)}>
          <option value="">Assign to…</option>
          <AssignOptions team={team} />
        </select>
      )}
    </>
  );
}
