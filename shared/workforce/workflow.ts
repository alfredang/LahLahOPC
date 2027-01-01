// Agentic Workflows (spec sections 27 and 40): a scheduled job drawn as a flowchart, the workflow's own steps in a run,
// and the mark its last run left on each. The same rules as WorkforceFlow.swift of TIA LahLah OPC.
import type { ToolDef } from "./providers";
import type { ExecStep, StepState } from "./steps";
import { TELLING_POINT, phonesReport, readReport, showsUpdate, tellingOf } from "./telling";
import { cut, STOPPED, type FlowState, type Run, type Schedule } from "./types";
import { saysNothing } from "./update";

export const STEP_TITLE_MAX = 60, POINT_MAX = 140, POINTS_MAX = 4, DECISIONS_MAX = 2;
/** A sentence of a step that starts with "If": the question, and what is done when the answer is yes. */
export interface FlowDecision { question: string; action: string }
export interface FlowStep { title: string; points: string[]; decisions: FlowDecision[] }

const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const bare = (line: string) => line.trim().replace(/^[-*\u2022]\s+/, "").trim();
/** The first sentence of the instructions: the line under the title of the workflow. */
export function flowSummary(instructions: string): string {
  const line = instructions.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const end = line.search(/[.!?](\s|$)/);
  return end < 0 ? line : line.slice(0, end + 1);
}
const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);
/** Adds a line of text to a step: its "If …, …" sentences as decisions, the rest as one point. */
function addLine(step: FlowStep, line: string, limit: number) {
  const rest: string[] = [];
  for (const sentence of line.split(/(?<=[.!?]) +/).map((x) => x.trim()).filter(Boolean)) {
    const found = step.decisions.length < DECISIONS_MAX ? /^if\s+([^,]+),\s*(.+)$/i.exec(sentence) : null;
    if (found) step.decisions.push({ question: `${capital(cut(found[1].trim(), STEP_TITLE_MAX))}?`, action: capital(cut(found[2].trim(), POINT_MAX)) });
    else rest.push(sentence);
  }
  const point = cut(bare(rest.join(" ")), POINT_MAX);
  if (point && step.points.length < limit) step.points.push(point);
}
/**
 * The steps of the instructions: the lines that start with a number and a full stop or bracket, in order. A step's title is
 * its text up to the first full stop or colon that ends a word; the rest, and the lines under it until the next step, are its
 * points and its decisions. Instructions without numbered lines give one box, `<agent> does the work`, with their first 3 lines.
 */
export function flowSteps(instructions: string, agent: string): FlowStep[] {
  const lines = instructions.replace(/\r\n?/g, "\n").split("\n");
  const steps: FlowStep[] = [];
  for (const line of lines) {
    const head = NUMBERED.exec(line);
    if (head) {
      const text = head[1].trim(), at = text.search(/[.:](\s|$)/);
      const step: FlowStep = { title: cut((at < 0 ? text : text.slice(0, at)).replace(/`|\*\*/g, "").trim(), STEP_TITLE_MAX), points: [], decisions: [] };
      steps.push(step);
      if (at >= 0) addLine(step, text.slice(at + 1).trim(), POINTS_MAX);
    } else if (steps.length && bare(line)) addLine(steps.at(-1)!, bare(line), POINTS_MAX);
  }
  if (steps.length) return steps;
  const one: FlowStep = { title: `${agent} does the work`, points: [], decisions: [] };
  for (const line of lines.map(bare)) if (line && !line.startsWith("#")) addLine(one, line, 3);
  return [one];
}

// ---- What the agent reports while it works (spec section 40) ----

/** A run's steps before anything happened. */
export const flowStart = (instructions: string, agent: string): FlowState[] => flowSteps(instructions, agent).map((s) => ({ title: s.title, state: "waiting", startedAt: null, endedAt: null, note: "" }));
export const STEP_TOOL = "workflow_step";
export const stepTool = (count: number): ToolDef => ({
  name: STEP_TOOL, description: "Say which step of this job you are at, so that the CEO can follow it. The steps are listed in your instructions.",
  schema: {
    type: "object", required: ["step"],
    properties: {
      step: { type: "integer", description: `The step's number, from 1 to ${count}.` },
      status: { type: "string", enum: ["started", "done", "skipped", "failed"], description: "started: you begin it now (default); the step before it is then done. done: you did it, also when it needed no tool or went together with another step. skipped: it is not needed. failed: it could not be done." },
      note: { type: "string", description: "What came out of it, or why it was skipped or failed, in one sentence." },
    },
  },
});
export const stepPrompt = (flow: FlowState[]) => `## The steps of this job
The CEO follows this job as a workflow with these steps:
${flow.map((s, i) => `${i + 1}. ${s.title}`).join("\n")}
Call workflow_step with the number of a step when you begin it, together with your first tool call of that step when you can. That marks the step before it as done. Report every step of the list. A step that needs no tool, such as reading what you were given here, or that you do together with another one, gets the status done. Call it with the status skipped when a step is not needed, and with the status failed and a short note when a step could not be done; then go on as the instructions say. Before your final answer, report every step that has no report yet, all in one turn. Never report as done what you did not do. Use the numbers of this list. Say nothing about it in your answer.`;
/** Takes one report. Returns the steps as they are now and the line for the log, or null when there is no such step. */
export function stepReport(flow: FlowState[], step: number, status: string, note: string, at: string): { flow: FlowState[]; line: string } | null {
  const old = Number.isInteger(step) ? flow[step - 1] : undefined;
  if (!old) return null;
  const state: FlowState["state"] = status === "done" || status === "skipped" || status === "failed" ? status : "running";
  const now: FlowState = { ...old, state, note: note.trim() ? note.trim().slice(0, 300) : old.note, ...(state === "running" ? { startedAt: old.startedAt ?? at, endedAt: null } : { endedAt: at }) };
  return {
    flow: flow.map((s): FlowState => (s === old ? now : state === "running" && s.state === "running" ? { ...s, state: "done", endedAt: at } : s)),
    line: `Step ${step} ${state === "running" ? "started" : state}: ${old.title}`,
  };
}

// ---- An execution of a job ----

const short = (text: string, max: number) => { const t = text.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t; };
/** "RUN-4F2A9C": a run's name in the table. */
export const runLabel = (id: string) => `RUN-${id.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 6).toUpperCase()}`;
/** What a run said to the CEO, without its `CEO:` lines; empty when it had nothing to tell. */
export function reportOf(run: Run): string {
  const { points, text } = readReport(run.output, run.startedAt);
  return points?.length === 0 || saysNothing(text) ? "" : text;
}
/** The first line of what a run said, or why it failed; empty when it said nothing. */
export const runSaid = (run: Run, max = 120) => (run.status === "failed" ? (wasStopped(run) ? "" : short(run.error, max)) : short(reportOf(run), max));

/** The steps of a run of a job: Trigger, the workflow's own steps, Report to the CEO. */
export function jobSteps(runs: Run[], run: Run, nameOf: (memberId: string) => string): ExecStep[] {
  const flow: FlowState[] = run.flow ?? [{ title: `${nameOf(run.memberId)} does the work`, state: "waiting", startedAt: null, endedAt: null, note: "" }];
  const going = run.status === "running", ok = run.status === "succeeded", stopped = wasStopped(run), single = flow.length === 1;
  // Where the run is: the step that is running, else the first one after the last report, else the report to the CEO.
  const running = flow.findIndex((s) => s.state === "running"), last = flow.findLastIndex((s) => s.state !== "waiting");
  const open = running >= 0 ? running : last + 1;
  const here: StepState = going ? "running" : stopped ? "stopped" : "failed";
  const step = (key: string, title: string, state: StepState, more: Partial<ExecStep> = {}): Omit<ExecStep, "n"> => ({ key: `${run.id}:${key}`, title, memberId: null, state, at: null, detail: "", bad: false, asked: "", answered: "", runId: run.id, ...more });
  const children = runs.filter((r) => r.parentRunId === run.id && r.origin !== "review").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const work = flow.map((s, i) => {
    let state: StepState;
    if (s.state === "done") state = "done";
    else if (s.state === "skipped" || s.state === "failed") state = s.state;
    else if (s.state === "running") state = ok ? "done" : here;
    else if (ok) state = single ? "done" : "unreported";
    else state = i === open ? here : i < open ? "unreported" : "unreached";
    const from = single ? run.startedAt : s.startedAt, to = s.endedAt ?? run.endedAt ?? "9999";
    const lines = s.note ? [s.note] : [];
    let answered = "";
    if (from && state !== "unreached") {
      const within = (at: string) => at >= from && at <= to;
      const helped = children.filter((c) => within(c.startedAt)), used = run.steps.filter((x) => x.kind === "tool" && within(x.at));
      const names = [...new Set(helped.map((c) => nameOf(c.memberId)))], tools = [...new Set(used.map((x) => x.title))];
      if (names.length) lines.push(`Asked ${names.join(", ")}`);
      if (tools.length) lines.push(`${tools.length} ${tools.length === 1 ? "tool" : "tools"}: ${tools.join(", ")}`);
      answered = [...helped.map((c) => `${nameOf(c.memberId)}: ${c.status === "failed" ? c.error : c.status === "running" ? "is working on it" : c.output}`), ...used.map((x) => `${x.title}  ${x.detail.split("\n")[0]}`)].join("\n");
    }
    const problem = i === open && state === "failed" && !!run.error;
    if (problem) lines.push(run.error);
    const at = state === "running" ? from : state === "unreported" || state === "unreached" ? null : s.endedAt ?? (single || s.state === "running" || i === open ? run.endedAt : s.startedAt);
    return step(String(i), s.title, state, { memberId: run.memberId, at, detail: lines.join("\n"), bad: state === "failed", asked: single ? run.input : "", answered });
  });
  const said = reportOf(run);
  const report = ok
    ? step("report", "Report to the CEO", said ? "done" : "skipped", { at: said ? run.endedAt : null, detail: said ? short(said, 90) : "Nothing to tell", answered: said })
    : open >= flow.length ? step("report", "Report to the CEO", here, { at: run.endedAt, detail: here === "failed" ? run.error : "", bad: here === "failed" }) : step("report", "Report to the CEO", "unreached");
  return [step("trigger", "Trigger", "done", { at: run.startedAt, detail: startedBy(run) }), ...work, report].map((s, i) => ({ ...s, n: i + 1 }));
}

// ---- The flowchart ----

export type BoxKind = "trigger" | "step" | "decision" | "report";
export type BoxMark = "none" | "done" | "failed" | "running";
/** The other way out of a decision, along a line to the right. `alert`: something went wrong; it is red and numbered. */
export interface FlowBranch { label: "Yes" | "No"; title: string; lines: string[]; alert: boolean; /** The last run went this way. */ taken: boolean }
export interface FlowNode { kind: BoxKind; title: string; tag: string; points: string[]; mark: BoxMark; branch?: FlowBranch }
export interface FlowFacts { agent: string; prompt: string; times: string; next: string; device: string; phone?: boolean; /** What the job tells the CEO (spec section 23). */ tells?: Schedule["tells"] }

const markOf = (s: ExecStep | undefined): BoxMark => (!s || s.state === "unreached" ? "none" : s.state === "failed" || s.state === "stopped" ? "failed" : s.state === "running" ? "running" : "done");
/** The flow of a job from top to bottom. `last` is its last run as steps (`jobSteps`), empty when it never ran. */
export function flowChart({ agent, prompt, times, next, device, phone, tells }: FlowFacts, last: ExecStep[] = []): FlowNode[] {
  const started = markOf(last[0]), report = last.at(-1), work = last.slice(1, -1), steps = flowSteps(prompt, agent);
  // The instructions changed since the last run: its steps are not these, so the marks are those of the run as a whole.
  const same = work.length === steps.length && work.every((w, i) => w.title === steps[i].title);
  const whole: BoxMark = !last.length ? "none" : last.some((s) => s.state === "running") ? "running" : work.some((s) => s.state === "failed" || s.state === "stopped") ? "failed" : "done";
  const telling = tellingOf({ tells });
  const finished = report?.state === "done" || report?.state === "skipped";
  const broke = !finished && last.some((s) => s.state === "failed" || s.state === "stopped");
  const decision = (title: string, mark: BoxMark, branch: Partial<FlowBranch> & { title: string }): FlowNode => ({ kind: "decision", title, tag: "", points: [], mark, branch: { label: "No", lines: [], alert: false, taken: false, ...branch } });
  return [
    { kind: "trigger", title: "Trigger", tag: "Schedule", points: [times, next].filter(Boolean), mark: started },
    decision("Ready to start?", started, { title: "It does not start", alert: true, lines: [`${agent} is stopped, or agents are switched off on ${device}`, `Set ${agent} to Active, or turn agents on in Company Setting ▸ Agents`] }),
    ...steps.flatMap((s, i): FlowNode[] => {
      const mark: BoxMark = same ? markOf(work[i]) : whole === "failed" && i > 0 ? "none" : whole;
      return [{ kind: "step", title: s.title, tag: agent, points: s.points, mark }, ...s.decisions.map((d) => decision(d.question, mark === "done" ? "done" : "none", { label: "Yes", title: d.action }))];
    }),
    decision("Finished?", finished ? "done" : broke ? "failed" : "none", { title: "The run failed", alert: true, taken: broke, lines: ["The step where it stopped is red here and on the Execution tab", ...(showsUpdate(telling, true) ? ["CEO Update shows it"] : []), ...(phone ? ["The CEO's phone gets a message"] : [])] }),
    decision("Anything to tell?", finished ? "done" : "none", { title: "It ends quietly", taken: report?.state === "skipped", lines: ["The run is on the Execution tab, and nothing is reported"] }),
    { kind: "report", title: "Report to the CEO", tag: "CEO Update", points: [TELLING_POINT[telling], ...(showsUpdate(telling, false) ? [] : ["Every run is on the Execution tab"]), ...(phone ? [phonesReport(telling) ? "It is sent to the CEO's phone" : "A failure is sent to the CEO's phone"] : [])], mark: report?.state === "skipped" ? "none" : markOf(report) },
  ];
}

/** The runs of one job, newest first: started by its schedule, or by "Run now". */
export const jobRuns = (runs: Run[], jobId: string): Run[] => runs.filter((r) => r.job === jobId && !r.parentRunId).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
export const startedBy = (run: Run) => `Started by: ${run.origin === "jobnow" ? "Run now" : "Schedule"}`;
/** A run the CEO stopped. "Nova is stopped. Set it to Active…" is a failure like any other. */
export const wasStopped = (run: Run) => run.status === "failed" && run.error === STOPPED;
export type JobShow = "all" | "completed" | "processing" | "failed" | "stopped";
export const JOB_SHOWS: [JobShow, string][] = [["all", "All"], ["completed", "Completed"], ["processing", "Processing"], ["failed", "Failed"], ["stopped", "Stopped"]];
export const jobShows = (run: Run, show: JobShow) =>
  show === "all" || (show === "processing" ? run.status === "running" : show === "completed" ? run.status === "succeeded" : show === "stopped" ? run.status === "failed" && wasStopped(run) : run.status === "failed" && !wasStopped(run));

/** How a workflow is doing in the list (spec section 47): the status of its newest execution. */
export type JobState = "running" | "completed" | "failed" | "stopped" | "never" | "earlier";
export const JOB_STATE: Record<JobState, string> = { running: "Running", completed: "Completed", failed: "Failed", stopped: "Stopped", never: "Not run yet", earlier: "Ran earlier" };
export const JOB_MARKS_MAX = 7;
const stateOf = (run: Run): JobState => (run.status === "running" ? "running" : run.status === "succeeded" ? "completed" : wasStopped(run) ? "stopped" : "failed");
export interface JobMark { id: string; at: string; ended: string | null; state: JobState }
/** `marks`: the last executions, the newest first. `lastRunAt` is for a job whose executions are no longer kept. */
export const jobStatus = (runs: Run[], jobId: string, lastRunAt?: string | null) => runsStatus(jobRuns(runs, jobId), lastRunAt);
/** The same for the runs of one workflow, the newest first: also those of Agent onboarding, which is no job. */
export function runsStatus(own: Run[], lastRunAt?: string | null): { state: JobState; marks: JobMark[]; error: string } {
  const state: JobState = own[0] ? stateOf(own[0]) : lastRunAt ? "earlier" : "never";
  return { state, marks: own.slice(0, JOB_MARKS_MAX).map((r) => ({ id: r.id, at: r.startedAt, ended: r.endedAt, state: stateOf(r) })), error: state === "failed" ? own[0].error : "" };
}
/** `10 workflows: 1 running, 8 completed, 1 failed`; empty when there is none. */
export function jobSummary(states: JobState[]): string {
  if (states.length === 0) return "";
  const parts = (Object.keys(JOB_STATE) as JobState[]).map((s) => [states.filter((x) => x === s).length, JOB_STATE[s].toLowerCase()] as const).filter(([n]) => n > 0);
  return `${states.length} ${states.length === 1 ? "workflow" : "workflows"}: ${parts.map(([n, word]) => `${n} ${word}`).join(", ")}`;
}
