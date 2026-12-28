// What the Live team view shows, worked out from the run records. Everything here is a fact on a run:
// there is no percentage, because no one knows how far a model has got.
import { isReview, type Member, type Run } from "./types";

export type BotState = "idle" | "thinking" | "waiting" | "done" | "failed";
export interface BotStatus { state: BotState; run: Run | null; /** While waiting: the member it waits for. */ waitingFor: string | null }
export interface Activity { key: string; at: string; kind: "start" | "step" | "done" | "failed"; memberId: string; /** Who gave the work, and gets the answer; null for the task itself. */ fromId: string | null; text: string; detail: string }

/** Started earlier first. Runs made in the same second keep the order they were made in (`runs` is newest first). An agent looking back is not part of the task's flow. */
const childrenOf = (runs: Run[], id: string) => runs.filter((r) => r.parentRunId === id && !isReview(r)).reverse().sort((a, b) => a.startedAt.localeCompare(b.startedAt));

/** A top-level run and everything under it, in the order the runs started. */
export function runTree(runs: Run[], top: Run): Run[] {
  const seen = new Set<string>();
  const walk = (r: Run): Run[] => (seen.has(r.id) ? [] : (seen.add(r.id), [r, ...childrenOf(runs, r.id).flatMap(walk)]));
  return walk(top);
}

const runStatus = (run: Run, runs: Run[]): BotStatus => {
  if (run.status !== "running") return { state: run.status === "failed" ? "failed" : "done", run, waitingFor: null };
  const child = runs.find((r) => r.parentRunId === run.id && r.status === "running" && !isReview(r));
  return child ? { state: "waiting", run, waitingFor: child.memberId } : { state: "thinking", run, waitingFor: null };
};

/** What a member is doing: its part in this task, else whatever else it is running, else nothing. */
export function botStatus(memberId: string, tree: Run[], runs: Run[]): BotStatus {
  const mine = tree.filter((r) => r.memberId === memberId).map((r) => runStatus(r, runs));
  const busy = mine.findLast((s) => s.state === "thinking") ?? mine.findLast((s) => s.state === "waiting") ?? mine.at(-1);
  if (busy) return busy;
  const other = runs.find((r) => r.memberId === memberId && r.status === "running" && !isReview(r));
  return other ? runStatus(other, runs) : { state: "idle", run: null, waitingFor: null };
}

/** Everything that happened in a task, in order. A hand-off is told by the run it started, not twice. */
export function activity(runs: Run[], top: Run, nameOf: (id: string) => string): Activity[] {
  const out: Activity[] = [];
  const walk = (run: Run, fromId: string | null) => {
    out.push({ key: `${run.id}:start`, at: run.startedAt, kind: "start", memberId: run.memberId, fromId, text: "", detail: run.input });
    const waiting = childrenOf(runs, run.id);
    run.steps.forEach((s, i) => {
      const next = waiting[0] && nameOf(waiting[0].memberId);
      const names = (x: string, who: string) => x === `Delegated to ${who}` || x === `Message to ${who}`;
      // A member renamed since then no longer matches the step's title: the run is its unless a later step names it.
      if (s.kind === "handoff" && next && (names(s.title, next) || (waiting[0].endedAt !== null && waiting[0].endedAt <= s.at && !run.steps.slice(i + 1).some((x) => x.kind === "handoff" && names(x.title, next))))) return walk(waiting.shift()!, run.memberId);
      out.push({ key: `${run.id}:${i}`, at: s.at, kind: "step", memberId: run.memberId, fromId: null, text: s.title, detail: s.detail });
    });
    waiting.forEach((c) => walk(c, run.memberId));
    if (run.status !== "running") out.push({ key: `${run.id}:end`, at: run.endedAt ?? run.startedAt, kind: run.status === "failed" ? "failed" : "done", memberId: run.memberId, fromId, text: "", detail: run.error });
  };
  walk(top, null);
  return out;
}

/**
 * How a task moved through the team, one line per hand-over: the task comes in, each piece of work goes out
 * ("ask") and its answer comes back to whoever asked ("back"), and the first agent gives the final answer.
 * `from` and `to` are member ids; null is the person or the trigger outside the team.
 */
export interface FlowStep { key: string; kind: "task" | "ask" | "back" | "answer"; run: Run; from: string | null; to: string | null; state: "done" | "running" | "failed" }
export function flow(runs: Run[], top: Run, boss: string | null): FlowStep[] {
  const ended = (r: Run) => (r.status === "running" ? "running" : r.status === "failed" ? "failed" : "done") as FlowStep["state"];
  const seen = new Set([top.id]);
  const under = (r: Run): FlowStep[] => childrenOf(runs, r.id).filter((c) => !seen.has(c.id) && seen.add(c.id)).flatMap((c) => [
    { key: `${c.id}:ask`, kind: "ask" as const, run: c, from: r.memberId, to: c.memberId, state: "done" as const },
    ...under(c),
    { key: `${c.id}:back`, kind: "back" as const, run: c, from: c.memberId, to: r.memberId, state: ended(c) },
  ]);
  return [
    { key: `${top.id}:task`, kind: "task", run: top, from: boss, to: top.memberId, state: "done" },
    ...under(top),
    { key: `${top.id}:answer`, kind: "answer", run: top, from: top.memberId, to: boss, state: ended(top) },
  ];
}
/** The human the first agent reports to, who gave the task and gets the answer. */
export const bossOf = (members: Member[], top: Run): string | null =>
  members.find((m) => m.kind === "human" && m.id === members.find((x) => x.id === top.memberId)?.managerId)?.id ?? null;

export const seconds = (from: string, to: string | number) => Math.max(0, Math.round(((typeof to === "number" ? to : Date.parse(to)) - Date.parse(from)) / 1000));
export const duration = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);

export interface Spot { member: Member; layer: number; /** Middle of the member, in slots of equal width. */ x: number; managerId: string | null }
/** The org chart as rows: each manager is above the middle of its reports. A member that is not shown is skipped, and its reports hang from the next one up. */
export function floorPlan(members: Member[], shown: (m: Member) => boolean): { spots: Spot[]; slots: number; layers: number } {
  const byId = new Map(members.map((m) => [m.id, m]));
  const visible = members.filter(shown);
  const ids = new Set(visible.map((m) => m.id));
  const manager = (m: Member) => {
    const seen = new Set([m.id]);
    for (let up = m.managerId; up !== null && !seen.has(up); up = byId.get(up)?.managerId ?? null) {
      if (ids.has(up)) return up;
      seen.add(up);
    }
    return null;
  };
  const above = new Map(visible.map((m) => [m.id, manager(m)]));
  const spots: Spot[] = [];
  let slots = 0, layers = 0;
  const place = (m: Member, layer: number): number => {
    layers = Math.max(layers, layer + 1);
    const xs = visible.filter((r) => above.get(r.id) === m.id).map((r) => place(r, layer + 1));
    const x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : slots++ + 0.5;
    spots.push({ member: m, layer, x, managerId: above.get(m.id) ?? null });
    return x;
  };
  visible.filter((m) => above.get(m.id) === null).forEach((m) => place(m, 0));
  return { spots, slots, layers };
}
