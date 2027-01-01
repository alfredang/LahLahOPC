// A task given to the team: what its row says. The link is `itemId`, on the run and on the board card.
import { personalTask } from "./log";
import { EVERYONE, crewById } from "./teams";
import type { Card, Run, Team } from "./types";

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

/** Where a task stands (spec section 33). */
export type TaskStatus = "todo" | "working" | "failed" | "review" | "done";
export const TASK_STATUS: Record<TaskStatus, string> = { todo: "To do", working: "In progress", failed: "Failed", review: "To review", done: "Done" };
const newestRun = (runs: Run[]) => runs.reduce<Run | undefined>((a, r) => (!a || r.startedAt > a.startedAt ? r : a), undefined);
/** The newest board card made from this task. */
export const taskCard = (team: Team, itemId: string): Card | undefined => team.cards.filter((c) => c.itemId === itemId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/** `runs` are the task's executions, in any order; `card` is its board card, if it has one. */
export function taskStatus(done: boolean, runs: Run[], card: Card | undefined): TaskStatus {
  if (done) return "done";
  const newest = newestRun(runs);
  if (newest?.status === "running") return "working";
  // A card that is still open counts unless an execution started after the card was made.
  if (card && card.status !== "done" && (!newest || newest.startedAt < card.createdAt)) return "working";
  if (newest?.status === "failed") return "failed";
  if (newest?.status === "succeeded" || card?.status === "done") return "review";
  return "todo";
}

/** What a task that nobody took says. */
export const NOT_ASSIGNED = "Not assigned";

/** Who the task was last given to: the team of its newest execution (for Everyone, the agent who took it), else the team or member of its card. */
export function taskAssignee(team: Team, runs: Run[], card: Card | undefined): string {
  const name = (id: string | null) => team.members.find((m) => m.id === id)?.name;
  const newest = newestRun(runs);
  if (newest) {
    const crew = crewById(team, newest.teamId);
    return crew.id === EVERYONE ? name(newest.memberId) ?? "A removed member" : crew.name;
  }
  if (card) {
    const crew = crewById(team, card.teamId);
    if (crew.id !== EVERYONE) return crew.name;
    const member = name(card.assigneeId);
    if (member) return member;
  }
  return NOT_ASSIGNED;
}

export interface TaskFacts { status: TaskStatus; assignee: string; /** The project's name. Null when it has none. */ project: string | null; /** Newest first. */ runs: Run[]; card: Card | undefined }
/** What a task's row and page say about it. */
export function taskFacts(item: { id: string; done: boolean; projectId?: string }, { team, runs }: { team: Team; runs: Run[] }): TaskFacts {
  const mine = taskRuns(runs, item.id), card = taskCard(team, item.id);
  const project = (team.projects ?? []).find((p) => p.id === item.projectId) ?? (team.projects ?? []).find((p) => p.id === mine[0]?.projectId);
  return { status: taskStatus(item.done, mine, card), assignee: taskAssignee(team, mine, card), project: project?.name ?? null, runs: mine, card };
}
