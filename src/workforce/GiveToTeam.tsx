// On a to-do's row: give it to the team, then how far the team is. The person ticks the to-do off, not the app.
import { Bot, Users } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { givenState } from "../../shared/workforce/given";
import { EVERYONE, allCrews, routeTask } from "../../shared/workforce/teams";
import { attempt, useShell } from "./ui";

export function GiveToTeam({ itemId, title, state, onError }: { itemId: string; title: string; state: WorkforceState; onError(message: string): void }) {
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const { team, runs, device } = state;
  const given = givenState(itemId, { team, runs, givenCards: device.givenCards });
  const crews = allCrews(team);
  const give = async (teamId: string) => {
    setBusy(true);
    try {
      const { board, to } = routeTask(team, { teamId });
      if (!board && to && !(await shell.consent())) return onError("Nothing was sent. Agents wait until you agree.");
      const given = await attempt(window.workforce.giveTask({ itemId, teamId }), (m) => m && onError(m));
      if (given !== undefined && board && to?.kind !== "human" && !device.consent) void shell.consent();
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
      {(!given || given.kind === "failed") && (crews.length === 1
        ? <button type="button" className="btn give" disabled={busy} onClick={() => void give(EVERYONE)}><Users size={13} />Give to the team</button>
        : (
          <select className="field pick give" aria-label={`Give to a team: ${title}`} disabled={busy} value="" onChange={(e) => void give(e.target.value.slice(1))}>
            <option value="">Give to a team…</option>
            {crews.map((c) => <option key={c.id} value={`:${c.id}`}>{c.name}</option>)}
          </select>
        ))}
    </>
  );
}
