// A goal that runs as a loop (spec section 36): an agent evaluates the goal and recommends a plan, the CEO approves,
// the agent acts and reports, the CEO reviews. Everything here is pure: the state table, the limits, the task the
// agent gets, the five boxes, the state in words and the sidebar's count. Runs are started by the main process.
import { enabledAgent, withLadders } from "./team";
import { GOAL_STATES, cut, iso, type Goal, type GoalLoop, type GoalPhase, type GoalState, type GoalStep, type GoalStepKind, type Member, type Team } from "./types";

export const GOAL = "goal";
export const GOAL_COMMENT_MAX = 4000, GOAL_STEP_MAX = 8000, GOAL_STEPS_MAX = 200;
/** What the agent is sent of the history: the newest steps, each cut short. */
export const TASK_STEPS = 12, TASK_STEP_MAX = 2000;
export const CHOOSE_AGENT = "Choose an active agent for this goal.";
export const APP_CLOSED = "The app closed before the agent finished.";

/** What can happen to a loop. `start` is the only one that needs no loop. */
export type LoopEvent =
  | { type: "start"; goal: string; name: string; agent: string }
  /** The run ended with an answer. `newest` is the id of the loop's newest run, when it is known. */
  | { type: "answer"; run: string; text: string; newest?: string }
  /** The run failed; the text is the error. Without `run` no run was going (the app had closed). */
  | { type: "failure"; run?: string; text: string; newest?: string }
  | { type: "approve"; comment?: string }
  | { type: "comment"; text: string }
  /** The CEO asks for a new plan, with a comment. */
  | { type: "replan"; text: string }
  | { type: "retry" }
  | { type: "reached" }
  | { type: "stop" };

export interface Stamp { at?: string; id?: () => string }
const newId = () => crypto.randomUUID().toLowerCase();
const comment = (text: unknown) => cut(typeof text === "string" ? text.trim() : "", GOAL_COMMENT_MAX);
const running = (state: GoalState | undefined) => state === "evaluating" || state === "acting";
/** A run goes while the loop is in one of these. */
export const loopRuns = (loop: Pick<GoalLoop, "state"> | null | undefined) => running(loop?.state);
/** Ended: the loop can be started again. */
export const loopEnded = (loop: Pick<GoalLoop, "state"> | null | undefined) => !loop || loop.state === "reached" || loop.state === "stopped";

/**
 * The state table. The loop after the event, or null when the event changes nothing (anything not in the table).
 * Entering `evaluating` or `acting` sets `phase`; the caller starts the run.
 */
export function moveLoop(loop: GoalLoop | null, event: LoopEvent, stamp: Stamp = {}): GoalLoop | null {
  const at = stamp.at ?? iso(), id = stamp.id ?? newId;
  const to = (state: GoalState, step?: { kind: GoalStepKind; text: string; run?: string }, phase?: GoalPhase): GoalLoop => {
    const { phase: was, steps, state: _state, ...rest } = loop!;
    const next: GoalStep[] = step ? [...steps, { id: id(), kind: step.kind, at, text: cut(step.text, GOAL_STEP_MAX), ...(step.run ? { run: step.run } : {}) }] : steps;
    const now = phase ?? was;
    return { ...rest, state, ...(now ? { phase: now } : {}), steps: next.slice(-GOAL_STEPS_MAX) };
  };
  if (event.type === "start") {
    if (!loopEnded(loop)) return null;
    const { phase: _phase, steps: _steps, state: _state, goal: _goal, name: _name, agent: _agent, ...unknown } = loop ?? ({} as Partial<GoalLoop>);
    return { ...unknown, goal: event.goal, name: event.name, agent: event.agent, state: "evaluating", phase: "evaluate", steps: (loop?.steps ?? []).slice(-GOAL_STEPS_MAX) };
  }
  if (!loop) return null;
  const { state } = loop;
  switch (event.type) {
    case "answer":
      if (!running(state) || (event.newest !== undefined && event.newest !== event.run)) return null;
      return state === "evaluating" ? to("plan", { kind: "plan", text: event.text, run: event.run }) : to("review", { kind: "report", text: event.text, run: event.run });
    case "failure":
      if (!running(state) || (event.newest !== undefined && event.newest !== event.run)) return null;
      return to("problem", { kind: "problem", text: event.text, run: event.run });
    case "approve":
      return state === "plan" ? to("acting", { kind: "approval", text: comment(event.comment) }, "act") : null;
    case "comment": {
      const text = comment(event.text);
      if (!text) return null;
      return state === "plan" ? to("evaluating", { kind: "comment", text }, "evaluate") : state === "review" ? to("acting", { kind: "comment", text }, "act") : null;
    }
    case "replan": {
      const text = comment(event.text);
      return text && state === "review" ? to("evaluating", { kind: "comment", text }, "evaluate") : null;
    }
    case "retry":
      return state === "problem" ? (loop.phase === "evaluate" ? to("evaluating", undefined, "evaluate") : to("acting", undefined, "act")) : null;
    case "reached":
      return state === "plan" || state === "review" || state === "problem" ? to("reached", { kind: "reached", text: "" }) : null;
    case "stop":
      return state === "reached" || state === "stopped" ? null : to("stopped", { kind: "stopped", text: "" });
  }
}

// ---- The task the agent gets ----

export const TASK_LINE: Record<GoalPhase, string> = { evaluate: "GOAL LOOP — EVALUATE AND PLAN", act: "GOAL LOOP — ACT AND REPORT" };
export const TASK_TEXT: Record<GoalPhase, string> = {
  evaluate: "Evaluate this company goal and recommend a plan. Do not act on it yet: the CEO must approve the plan first. Answer with these headings: Evaluation (is the goal clear, measurable and reachable, and what is missing), Where we stand, Recommended plan (numbered steps, each with who does it and by when), What I need from the CEO, How we will know the goal is reached.",
  act: "The CEO approved the plan for this company goal. Do the next part of it now with your tools and your team, as far as you can in one run. Answer with these headings: What I did, Results, What is left, Is the goal reached (yes or no, and why), What I need from the CEO.",
};
export const HISTORY = "History of this goal, oldest first:";
export const NEWEST_COMMENT = "The CEO's newest comment, which you must follow: ";
/** One step as the agent reads it: `[kind] text`, and the kind alone when there is no text. */
export const stepBlock = (step: Pick<GoalStep, "kind" | "text">) => { const text = cut(step.text, TASK_STEP_MAX).trim(); return text ? `[${step.kind}] ${text}` : `[${step.kind}]`; };
/** The blocks of the newest steps, oldest first, and how many earlier ones were left out. */
export function historyBlocks(steps: GoalStep[]): { left: number; blocks: string[] } {
  return { left: Math.max(0, steps.length - TASK_STEPS), blocks: steps.slice(-TASK_STEPS).map(stepBlock) };
}
/** The first line and the instruction, the goal, the history when there is one, and the CEO's newest comment when it is the newest step. */
export function goalTask(phase: GoalPhase, name: string, steps: GoalStep[] = []): string {
  const parts = [`${TASK_LINE[phase]}\n${TASK_TEXT[phase]}`, `Goal: ${name}`];
  if (steps.length) {
    const { left, blocks } = historyBlocks(steps);
    parts.push(left ? `${HISTORY}\n(${left} earlier steps left out)` : HISTORY, ...blocks);
  }
  const newest = steps.at(-1);
  if (newest?.kind === "comment") parts.push(`${NEWEST_COMMENT}${newest.text}`);
  return parts.join("\n\n");
}

// ---- What the page draws ----

export const GOAL_BOXES = ["Goal", "Evaluate and plan", "Approve", "Act", "Review"] as const;
export type BoxMark = "none" | "present" | "failed" | "done";
/** The five boxes with the box of the present state marked. A problem marks the box of its phase as failed; reached marks all five as done. */
export function goalBoxes(loop: Pick<GoalLoop, "state" | "phase"> | null | undefined): { title: string; mark: BoxMark }[] {
  const marks: BoxMark[] = GOAL_BOXES.map(() => "none");
  const state = loop?.state;
  if (state === "reached") marks.fill("done");
  else if (state === "evaluating") marks[1] = "present";
  else if (state === "plan") marks[2] = "present";
  else if (state === "acting") marks[3] = "present";
  else if (state === "review") marks[4] = "present";
  else if (state === "problem") marks[loop!.phase === "act" ? 3 : 1] = "failed";
  return GOAL_BOXES.map((title, i) => ({ title, mark: marks[i] }));
}

export const STATE_WORDS: Record<GoalState, string> = {
  evaluating: "Agent is evaluating", plan: "Plan waits for your approval", acting: "Agent is working", review: "Report waits for your review", problem: "Problem", reached: "Reached", stopped: "Stopped",
};
export const NOT_STARTED = "Not started";
export const stateWords = (loop: Pick<GoalLoop, "state"> | null | undefined) => (loop ? STATE_WORDS[loop.state] ?? NOT_STARTED : NOT_STARTED);
export const STEP_WORDS: Record<GoalStepKind, string> = { plan: "Plan", approval: "You approved the plan", report: "Report", comment: "Your comment", problem: "Problem", reached: "Goal reached", stopped: "Stopped" };
export const stepWords = (kind: string) => STEP_WORDS[kind as GoalStepKind] ?? kind;

// ---- The loop picture: how agents reach a goal for the CEO ----

export type PictureWho = "ceo" | "agent";
/** The six stops. 1 to 4 are the ring; 0 leads in and 5 is the way out. */
export const PICTURE_STOPS: { title: string; who: PictureWho; line: string }[] = [
  { title: GOAL_BOXES[0], who: "ceo", line: "You set it" },
  { title: GOAL_BOXES[1], who: "agent", line: "Agent recommends actions" },
  { title: GOAL_BOXES[2], who: "ceo", line: "You approve or change them" },
  { title: GOAL_BOXES[3], who: "agent", line: "Agent takes the actions" },
  { title: GOAL_BOXES[4], who: "ceo", line: "You review the results" },
  { title: "Goal reached", who: "ceo", line: "You close it" },
];
/** The lines between the stops, as from and to. The one from 4 to 1 closes the ring. */
export const PICTURE_LINES: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 1], [4, 5]];
export const NEXT_ACTIONS = "Next actions";
export const BEAT_MS = 3600;
export interface Beat { stop: number; round: number; text: string }
export const EXAMPLE: Beat[] = [
  { stop: 0, round: 1, text: "Open a second shop by June." },
  { stop: 1, round: 1, text: "I recommend: shortlist three sites, set a rent limit and plan the hiring." },
  { stop: 2, round: 1, text: "Approved. Keep the rent under $6,000." },
  { stop: 3, round: 1, text: "Done. Three sites are shortlisted, all under $6,000." },
  { stop: 4, round: 1, text: "Good work. Take site two, and plan the next actions." },
  { stop: 1, round: 2, text: "I recommend: book the fit-out for April and hire two people." },
  { stop: 2, round: 2, text: "Approved. Go ahead." },
  { stop: 3, round: 2, text: "Done. The fit-out is finished and two people are hired." },
  { stop: 4, round: 2, text: "The shop is ready to open. No more actions needed." },
  { stop: 5, round: 2, text: "Goal reached in two rounds." },
];
export type PictureMark = "working" | "waiting" | "failed" | "reached";
/** Who says the words is the agent, except at the end. */
export interface LivePicture extends Beat { mark: PictureMark; who: PictureWho }
const LIVE: Record<Exclude<GoalState, "stopped">, { stop: number; mark: PictureMark; who: PictureWho; text: string }> = {
  evaluating: { stop: 1, mark: "working", who: "agent", text: "I am evaluating the goal and writing a plan." },
  plan: { stop: 2, mark: "waiting", who: "agent", text: "My plan is ready. Approve it, or ask for changes." },
  acting: { stop: 3, mark: "working", who: "agent", text: "I am taking the actions you approved." },
  review: { stop: 4, mark: "waiting", who: "agent", text: "My report is ready. Review it and give me the next actions." },
  problem: { stop: 1, mark: "failed", who: "agent", text: "I ran into a problem. Read it below, then try again." },
  reached: { stop: 5, mark: "reached", who: "ceo", text: "Goal reached." },
};
/** What the picture shows of a real loop, or null when it plays the example (no loop, or a stopped one). */
export function livePicture(loop: Pick<GoalLoop, "state" | "phase" | "steps"> | null | undefined): LivePicture | null {
  if (!loop || loop.state === "stopped" || !LIVE[loop.state]) return null;
  const live = LIVE[loop.state];
  const reports = loop.steps.filter((s) => s.kind === "report").length;
  return { ...live, stop: loop.state === "problem" && loop.phase === "act" ? 3 : live.stop, round: Math.max(1, loop.state === "review" || loop.state === "reached" ? reports : reports + 1) };
}

/** A loop waits for the CEO after a plan, after a report and after a problem. */
export const waitsForCeo = (loop: Pick<GoalLoop, "state"> | null | undefined) => loop?.state === "plan" || loop?.state === "review" || loop?.state === "problem";
/** How many goals wait for the CEO: the sidebar's count. With `goals`, only the loops of goals that are there count. */
export const goalsWaiting = (loops: Pick<GoalLoop, "goal" | "state">[] | undefined, goals?: Pick<Goal, "id">[]): number =>
  (loops ?? []).filter((l) => waitsForCeo(l) && (!goals || goals.some((g) => g.id === l.goal))).length;
/** The goals as the page lists them: reached ones last, each group in the order of the file. */
export const goalsInOrder = <G extends Pick<Goal, "achieved">>(goals: G[]): G[] => [...goals.filter((g) => !g.achieved), ...goals.filter((g) => g.achieved)];
export const loopOf = (team: Pick<Team, "goalLoops">, goalId: string): GoalLoop | null => team.goalLoops?.find((l) => l.goal === goalId) ?? null;
/** The agents a loop can be given to: the active ones, the coordinator first. */
export function loopAgents(team: Team, coordinatorId: string | null | undefined): Member[] {
  const active = team.members.filter(enabledAgent);
  return [...active.filter((m) => m.id === coordinatorId), ...active.filter((m) => m.id !== coordinatorId)];
}

// ---- The team file ----

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
/** As it is stored: the known fields in the order of the spec, `phase` and `run` left out when there is none. Fields this app does not know are kept. */
export function tidyLoop(loop: GoalLoop): GoalLoop {
  const { goal, name, agent, state, phase, steps, ...unknown } = loop;
  return {
    ...unknown, goal, name, agent, state, ...(phase === "evaluate" || phase === "act" ? { phase } : {}),
    steps: steps.slice(-GOAL_STEPS_MAX).map(({ id, kind, at, text, run, ...more }) => ({ ...more, id, kind, at, text: cut(text, GOAL_STEP_MAX), ...(run ? { run } : {}) })),
  };
}
/** A loop or a step that cannot be read is skipped instead of refusing the file. A loop is kept even when this app has no goal with its id: another app may keep its goals elsewhere. */
export function readGoalLoops(raw: unknown): GoalLoop[] {
  const seen = new Set<string>();
  const out: GoalLoop[] = [];
  for (const l of Array.isArray(raw) ? raw : []) {
    if (!isObj(l) || typeof l.goal !== "string" || !l.goal || seen.has(l.goal) || !GOAL_STATES.includes(l.state as GoalState)) continue;
    seen.add(l.goal);
    const steps = (Array.isArray(l.steps) ? l.steps : []).filter(isObj).filter((s) => typeof s.kind === "string" && s.kind)
      .map((s) => ({ ...s, id: str(s.id) || newId(), kind: s.kind as GoalStepKind, at: str(s.at) || iso(), text: str(s.text), run: str(s.run) || undefined }));
    out.push(tidyLoop({ ...l, goal: l.goal, name: str(l.name), agent: str(l.agent), state: l.state as GoalState, phase: l.phase as GoalPhase, steps }));
  }
  return out;
}
/** A team without loops is written without the key, as an older app wrote it. */
export function withGoalLoops<T extends { goalLoops?: GoalLoop[] }>(team: T, loops: GoalLoop[]): T {
  const { goalLoops: _loops, ...rest } = team;
  return { ...rest, ...(loops.length ? { goalLoops: loops.map(tidyLoop) } : {}) } as T;
}

// ---- What the CEO does, on the team ----

export type GoalAction =
  /** Starts the loop, or starts it again, with this agent. */
  | { type: "start"; goal: string; agent: string }
  | { type: "approve"; goal: string; comment?: string }
  | { type: "comment"; goal: string; text: string }
  | { type: "replan"; goal: string; text: string }
  | { type: "retry"; goal: string }
  | { type: "reached"; goal: string }
  | { type: "stop"; goal: string }
  /** Another agent for the loop, in any state in which no run goes. */
  | { type: "agent"; goal: string; agent: string };
/** `run` says that the loop entered `evaluating` or `acting`: the caller starts one run of the loop's agent. */
export type GoalEdit = { ok: true; team: Team; run: boolean } | { ok: false; error: string };

const activeAgent = (team: Team, id: string) => enabledAgent(team.members.find((m) => m.id === id));
const putLoop = (team: Team, loop: GoalLoop): Team =>
  withGoalLoops(team, team.goalLoops?.some((l) => l.goal === loop.goal) ? team.goalLoops.map((l) => (l.goal === loop.goal ? loop : l)) : [...(team.goalLoops ?? []), loop]);

/** One action of the CEO. An action the table does not have changes nothing; one that would start a run is refused when the loop has no active agent. */
export function goalAction(team: Team, action: GoalAction, stamp: Stamp = {}): GoalEdit {
  const fail = (error: string): GoalEdit => ({ ok: false, error });
  const goal = team.goals?.find((g) => g.id === action?.goal);
  if (!goal) return fail("That goal no longer exists.");
  const loop = loopOf(team, goal.id);
  if (action.type === "agent") {
    if (!loop || loopRuns(loop)) return fail(loop ? "The agent cannot be changed while it works on the goal." : "Start the loop first.");
    if (!activeAgent(team, action.agent)) return fail(CHOOSE_AGENT);
    return { ok: true, team: putLoop(team, { ...loop, agent: action.agent }), run: false };
  }
  if ((action.type === "comment" || action.type === "replan") && !comment(action.text)) return fail("Write a comment first.");
  const event: LoopEvent = action.type === "start" ? { type: "start", goal: goal.id, name: goal.name, agent: typeof action.agent === "string" && action.agent ? action.agent : loop?.agent ?? "" } : action;
  const next = moveLoop(loop, event, stamp);
  if (!next) return { ok: true, team, run: false };
  const run = loopRuns(next);
  if (run && !activeAgent(team, next.agent)) return fail(CHOOSE_AGENT);
  // The loop carries the name the goal has when a run starts.
  const saved = putLoop(team, run ? { ...next, name: goal.name } : next);
  if (next.state !== "reached" || goal.achieved) return { ok: true, team: saved, run };
  // Reached also ticks the goal.
  return { ok: true, team: withLadders(saved, saved.goals!.map((g) => (g.id === goal.id ? { ...g, achieved: true as const } : g)), saved.ceoNotes ?? []), run };
}

/** A run of a loop ended: its answer, or the error it failed with. Null when it changes nothing (the loop was stopped, or the run is not its newest). */
export function goalRunEnded(team: Team, goalId: string, run: { id: string; status: string; output: string; error: string }, newest: string | undefined, stamp: Stamp = {}): Team | null {
  const loop = loopOf(team, goalId);
  if (!loop) return null;
  const next = moveLoop(loop, run.status === "succeeded" ? { type: "answer", run: run.id, text: run.output, newest } : { type: "failure", run: run.id, text: run.error || "It failed.", newest }, stamp);
  return next ? putLoop(team, next) : null;
}
/** When the app opens: a loop found in `evaluating` or `acting` with no run going becomes a problem. Null when there is none. */
export function recoverLoops(team: Team, going: (goalId: string) => boolean = () => false, stamp: Stamp = {}): Team | null {
  let changed = false;
  const loops = (team.goalLoops ?? []).map((l) => {
    if (!loopRuns(l) || going(l.goal)) return l;
    changed = true;
    return moveLoop(l, { type: "failure", text: APP_CLOSED }, stamp)!;
  });
  return changed ? withGoalLoops(team, loops) : null;
}
/** Without the loops of goals that are gone from `goals`. Used when a goal is removed. */
export const dropLoop = (team: Team, goalId: string): Team => withGoalLoops(team, (team.goalLoops ?? []).filter((l) => l.goal !== goalId));
