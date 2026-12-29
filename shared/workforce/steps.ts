// Executions as steps, and where a team stands in the live view (spec section 22). Read from the run records; nothing is stored.
import { asked } from "./memory";
import { flow } from "./live";
import { EVERYONE, crewById, type Crew } from "./teams";
import { STOPPED, isReview, type Member, type Mode, type Run, type Team } from "./types";

export type ExecStatus = "running" | "completed" | "failed" | "stopped";
export const EXEC_STATUS: Record<ExecStatus, string> = { running: "Running", completed: "Completed", failed: "Failed", stopped: "Stopped" };
export const execStatus = (run: Run): ExecStatus => (run.status === "running" ? "running" : run.status === "succeeded" ? "completed" : run.error === STOPPED ? "stopped" : "failed");

/** The last three are of a workflow's own steps (spec section 40). */
export type StepState = "done" | "failed" | "running" | "unreached" | "stopped" | "skipped" | "unreported";
export const STEP_STATE: Record<StepState, string> = { done: "Completed", failed: "Failed", running: "Running", unreached: "Not reached", stopped: "Stopped", skipped: "Not needed", unreported: "Not reported" };
export interface ExecStep {
  /** From 1. */
  n: number;
  key: string;
  title: string;
  /** Who did it: a member, or null for whoever gave the task from outside the team. */
  memberId: string | null;
  state: StepState;
  /** When it happened, or null while it has not. */
  at: string | null;
  /** The number of tools used and their names, or the error. */
  detail: string;
  /** The detail is an error. */
  bad: boolean;
  /** What the agent of this step was asked, and what it answered. */
  asked: string;
  answered: string;
  runId: string;
}

/** "2 tools: web_search, board_add", each name once, in the order first used. */
export function toolsLine(run: Run): string {
  const names = [...new Set(run.steps.filter((s) => s.kind === "tool").map((s) => s.title))];
  return names.length === 0 ? "No tools" : `${names.length} ${names.length === 1 ? "tool" : "tools"}: ${names.join(", ")}`;
}

/**
 * The steps of a task, in the order of section 14: the task comes in, each hand-over ("Asked <name>"), each answer
 * coming back ("<name> answered"), and the final answer. The final answer is not reached while a hand-over is still
 * running; otherwise it is as the first agent's own run is.
 */
export function execSteps(runs: Run[], top: Run, boss: string | null, nameOf: (memberId: string) => string): ExecStep[] {
  const said = (r: Run) => (r.status === "failed" ? r.error : r.output);
  const all = flow(runs, top, boss);
  const handing = all.some((s) => s.kind === "back" && s.state === "running");
  const last: StepState = handing ? "unreached" : top.status === "running" ? "running" : top.status === "succeeded" ? "done" : "failed";
  return all.map((s, i) => {
    const r = s.run, failed = r.status === "failed";
    const base = { n: i + 1, key: s.key, runId: r.id, asked: asked(r.input), answered: said(r), bad: false };
    if (s.kind === "task") return { ...base, title: "Task comes in", memberId: s.from, state: "done" as const, at: r.startedAt, detail: `For ${nameOf(r.memberId)}` };
    if (s.kind === "ask") return { ...base, title: `Asked ${nameOf(r.memberId)}`, memberId: s.from, state: "done" as const, at: r.startedAt, detail: `${nameOf(s.from!)} handed a part over` };
    if (s.kind === "back") return { ...base, title: `${nameOf(r.memberId)} answered`, memberId: r.memberId, state: s.state, at: r.endedAt, detail: failed ? r.error : toolsLine(r), bad: failed };
    return { ...base, title: "Final answer", memberId: r.memberId, state: last, at: last === "done" || last === "failed" ? r.endedAt : null, detail: failed ? r.error : toolsLine(r), bad: failed };
  });
}

/** The one line under a task's marks: where it was stopped, else the first step that failed (`workflow`: every one, spec section 40), else the first that is running, else that all are done. */
export function stepLine(steps: ExecStep[], workflow = false): string {
  const at = (state: StepState) => steps.filter((s) => s.state === state).map((s) => s.title);
  const [stopped] = at("stopped"), failed = at("failed"), [running] = at("running"), silent = at("unreported").length;
  return stopped ? `Stopped at: ${stopped}` : failed.length ? `Issue at: ${workflow ? failed.join(", ") : failed[0]}` : running ? `Now at: ${running}` : silent ? `Done, ${silent} ${silent === 1 ? "step" : "steps"} not reported` : "All steps done";
}

export type ExecShow = "all" | ExecStatus;
/** The tasks of one filter that have every word of the search in the task, the answer, who took it or its team. */
export function filterTasks(tasks: Run[], show: ExecShow, query: string, words: (run: Run) => string): Run[] {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  // "Failed" also holds the tasks the CEO stopped: neither was finished.
  return tasks.filter((r) => (show === "all" || execStatus(r) === show || (show === "failed" && execStatus(r) === "stopped")) && wanted.every((w) => `${r.input}\n${r.output}\n${words(r)}`.toLowerCase().includes(w)));
}

// ---- A team in motion ----

export type Layout = "chart" | "hub" | "a2a" | "kanban";
/** How the live view draws a task: the org chart for Everyone, else the structure of the task. */
export function layoutOf(team: Team, top: Run | undefined): { layout: Layout; crew: Crew } {
  const crew = crewById(team, top?.teamId);
  if (!top || crew.id === EVERYONE || top.direct) return { layout: "chart", crew };
  const mode: Mode = top.origin === "card" ? "kanban" : top.mode ?? crew.mode;
  return { layout: mode, crew };
}

export interface RingSpot { member: Member; /** From -1 to 1, the middle of the ring at 0. */ x: number; y: number }
/** Hub: `centre` in the middle and the others on a ring around it. A2A (`centre` null): everyone on the circle. The first is at the top, then clockwise. */
export function ringPlan(members: Member[], centre: string | null): RingSpot[] {
  const mid = members.find((m) => m.id === centre);
  const ring = members.filter((m) => m !== mid);
  const round = (n: number) => Math.round(n * 1000) / 1000 + 0;
  return [
    ...(mid ? [{ member: mid, x: 0, y: 0 }] : []),
    ...ring.map((member, i) => { const a = (2 * Math.PI * i) / ring.length - Math.PI / 2; return { member, x: round(Math.cos(a)), y: round(Math.sin(a)) }; }),
  ];
}
/** Who is drawn for a task of a team: its members that are switched on, and anyone else who took part. */
export function castOf(team: Team, crew: Crew, tree: Run[]): Member[] {
  const involved = new Set(tree.filter((r) => !isReview(r)).map((r) => r.memberId));
  return team.members.filter((m) => (crew.members.some((c) => c.id === m.id) && m.enabled) || involved.has(m.id));
}
