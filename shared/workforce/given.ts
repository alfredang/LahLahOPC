// A to-do given to the team: what its row says. The link is local: `itemId` on the run, and for a board card
// the device's `givenCards`. Nothing about it is in the team file.
import type { Run, Team } from "./types";

export interface GivenState { kind: "waiting" | "working" | "done" | "failed"; text: string; /** The run to show; null while a card waits for its first one. */ runId: string | null }

export function givenState(itemId: string, { team, runs, givenCards }: { team: Team; runs: Run[]; givenCards: Record<string, string> }): GivenState | null {
  const name = (id: string | null) => team.members.find((m) => m.id === id)?.name ?? "a removed member";
  const run = runs.find((r) => r.itemId === itemId); // newest first
  const card = team.cards.filter((c) => givenCards[c.id] === itemId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const runId = run?.id ?? null;
  if (run?.status === "running") return { kind: "working", text: `${name(run.memberId)} is working`, runId };
  // A card says more than its last run, which may only have triaged it. A later task given another way goes first.
  if (card && (!run || run.origin === "card" || run.startedAt < card.createdAt)) {
    if (card.status === "running") return { kind: "working", text: `${name(card.assigneeId)} is working`, runId };
    if (card.status === "blocked") return { kind: "failed", text: "Failed", runId };
    if (card.status === "review" || card.status === "done") return { kind: "done", text: `Done by ${name(card.assigneeId)}`, runId };
    return { kind: "waiting", text: "On the board", runId };
  }
  if (!run) return null;
  return run.status === "failed" ? { kind: "failed", text: "Failed", runId } : { kind: "done", text: `Done by ${name(run.memberId)}`, runId };
}
