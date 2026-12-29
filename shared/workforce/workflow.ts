// Agentic workflows (spec section 27): a scheduled job drawn as boxes from top to bottom, and the mark its last run left on each.
import { cut, STOPPED, type Run } from "./types";
import { TELLING_POINT, tellingOf } from "./telling";
import { saysNothing } from "./update";

export const STEP_TITLE_MAX = 60, POINT_MAX = 140, POINTS_MAX = 4;
export interface FlowStep { title: string; points: string[] }

const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const bare = (line: string) => line.trim().replace(/^[-*\u2022]\s+/, "").trim();
/** The first sentence of the instructions: the line under the title of the workflow. */
export function flowSummary(instructions: string): string {
  const line = instructions.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const end = line.search(/[.!?](\s|$)/);
  return end < 0 ? line : line.slice(0, end + 1);
}
/**
 * The steps of the instructions: the lines that start with a number and a full stop or bracket, in order. A step's title is
 * its text up to the first full stop or colon; the rest, and the lines under it until the next step, are its points.
 * Instructions without numbered lines give one box, `<agent> does the work`, with their first 3 lines as its points.
 */
export function flowSteps(instructions: string, agent: string): FlowStep[] {
  const lines = instructions.replace(/\r\n?/g, "\n").split("\n");
  const steps: FlowStep[] = [];
  for (const line of lines) {
    const head = NUMBERED.exec(line);
    if (head) {
      const text = head[1].trim(), at = text.search(/[.:]/);
      const rest = at < 0 ? "" : text.slice(at + 1).trim();
      steps.push({ title: cut(at < 0 ? text : text.slice(0, at).trim(), STEP_TITLE_MAX), points: rest ? [rest] : [] });
    } else if (steps.length && bare(line)) steps.at(-1)!.points.push(bare(line));
  }
  if (steps.length === 0) return [{ title: `${agent} does the work`, points: lines.map((l) => l.trim()).filter(Boolean).slice(0, 3).map((p) => cut(p, POINT_MAX)) }];
  return steps.map((s) => ({ title: s.title, points: s.points.slice(0, POINTS_MAX).map((p) => cut(p, POINT_MAX)) }));
}

export type BoxKind = "trigger" | "step" | "report";
export type BoxMark = "none" | "done" | "failed" | "running";
export interface FlowBox { kind: BoxKind; title: string; tag: string; points: string[]; mark: BoxMark }
/**
 * The boxes of a job, in order: Trigger, the steps of the instructions, Report to the CEO. `last` is its last run:
 * Trigger is ticked once the agent started; the steps are all running while it runs, all ticked when it succeeded, and the
 * first is crossed when it failed; Report is ticked when the run succeeded and said something.
 */
export function flowBoxes(job: { prompt: string; tells?: string }, agent: string, times: string, next: string, last: Run | undefined, phone = false): FlowBox[] {
  const failed = last?.status === "failed", ok = last?.status === "succeeded", running = last?.status === "running";
  const steps = flowSteps(job.prompt, agent);
  return [
    { kind: "trigger", title: "Trigger", tag: "Schedule", points: [times, next].filter(Boolean), mark: last ? "done" : "none" },
    ...steps.map((s, i): FlowBox => ({ kind: "step", title: s.title, tag: agent, points: s.points, mark: running ? "running" : ok ? "done" : failed && i === 0 ? "failed" : "none" })),
    { kind: "report", title: "Report to the CEO", tag: "CEO Update", points: [TELLING_POINT[tellingOf(job)], ...(phone ? ["It is sent to the CEO's phone"] : [])], mark: ok && !saysNothing(last!.output) ? "done" : "none" },
  ];
}

/** The runs of one job, newest first: started by its schedule, or by "Run now". */
export const jobRuns = (runs: Run[], jobId: string): Run[] => runs.filter((r) => r.job === jobId && !r.parentRunId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
export const startedBy = (run: Run) => `Started by: ${run.origin === "jobnow" ? "Run now" : "Schedule"}`;
/** A stopped run is a failed run whose error says it was stopped. */
export const wasStopped = (run: Run) => /stopped/i.test(run.error);
export type JobShow = "all" | "completed" | "processing" | "failed" | "stopped";
export const JOB_SHOWS: [JobShow, string][] = [["all", "All"], ["completed", "Completed"], ["processing", "Processing"], ["failed", "Failed"], ["stopped", "Stopped"]];
export const jobShows = (run: Run, show: JobShow) =>
  show === "all" || (show === "processing" ? run.status === "running" : show === "completed" ? run.status === "succeeded" : show === "stopped" ? run.status === "failed" && wasStopped(run) : run.status === "failed" && !wasStopped(run));
