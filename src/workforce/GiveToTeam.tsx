// On a to-do's row: give it to the team, then how far the team is. The person ticks the to-do off, not the app.
import { Bot, Users } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { givenState } from "../../shared/workforce/given";
import { attempt, useShell } from "./ui";

export function GiveToTeam({ itemId, title, state, onError }: { itemId: string; title: string; state: WorkforceState; onError(message: string): void }) {
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const { team, runs, device } = state;
  const given = givenState(itemId, { team, runs, givenCards: device.givenCards });
  const give = async () => {
    setBusy(true);
    try {
      const board = team.mode === "kanban";
      if (!board && team.members.length > 0 && !(await shell.consent())) return onError("Nothing was sent. Agents wait until you agree.");
      if (await attempt(window.workforce.giveItem(itemId), (m) => m && onError(m)) && board && !device.consent) void shell.consent();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {given && (
        <button type="button" className={`given ${given.kind}`} data-given={given.kind} aria-label={`${given.text}: ${title}`}
          title={given.runId ? "Show its log" : "Show the board"} onClick={() => given.runId || team.mode !== "kanban" ? shell.go("tasks", "log", given.runId) : shell.go("tasks", "board")}>
          <Bot size={13} /><span className="clip">{given.text}</span>
        </button>
      )}
      {(!given || given.kind === "failed") && <button type="button" className="btn give" disabled={busy} onClick={() => void give()}><Users size={13} />Give to the team</button>}
    </>
  );
}
