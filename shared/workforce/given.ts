// A task given to the team: what its row says. The link is `itemId`, on the run and on the board card.
import { personalTask } from "./log";
import type { Run, Team } from "./types";

/** The executions of a task (spec section 31): the top-level runs it was given as, newest first. */
export const taskRuns = (runs: Run[], itemId: string): Run[] => runs.filter((r) => r.itemId === itemId && !r.parentRunId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));

export interface GivenState { kind: "waiting" | "working" | "done" | "failed"; text: string; /** The run to show; null while a card waits for its first one. */ runId: string | null }

export function givenState(itemId: string, { team, runs }: { team: Team; runs: Run[] }): GivenState | null {
  const name = (id: string | null) => team.members.find((m) => m.id === id)?.name ?? "a removed member";
  const run = runs.find((r) => r.itemId === itemId); // newest first
  const card = team.cards.filter((c) => c.itemId === itemId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const runId = run?.id ?? null;
  if (run?.status === "running") return { kind: "working", text: `${name(run.memberId)} is working`, runId };
  // A card says more than its last run, which may only have triaged it. A later task given another way goes first.
  if (card && (!run || run.origin === "card" || run.startedAt < card.createdAt)) {
    const person = team.members.find((m) => m.id === card.assigneeId && m.kind === "human");
    if (person) return { ...(card.status === "done" ? { kind: "done", text: `Done by ${person.name}` } : { kind: "waiting", text: `Waiting for ${person.name}` }), runId: personalTask(card).id };
    if (card.status === "running") return { kind: "working", text: `${name(card.assigneeId)} is working`, runId };
    if (card.status === "blocked") return { kind: "failed", text: "Failed", runId };
    if (card.status === "review" || card.status === "done") return { kind: "done", text: `Done by ${name(card.assigneeId)}`, runId };
    return { kind: "waiting", text: "On the board", runId };
  }
  if (!run) return null;
  return run.status === "failed" ? { kind: "failed", text: "Failed", runId } : { kind: "done", text: `Done by ${name(run.memberId)}`, runId };
}
