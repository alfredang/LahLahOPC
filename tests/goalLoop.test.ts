// Spec section 36: the CEO section, and a goal that runs as a loop. Every test vector of the section.
import { describe, expect, it } from "vitest";
import {
  APP_CLOSED, CHOOSE_AGENT, GOAL_STEPS_MAX, GOAL_STEP_MAX, HISTORY, TASK_LINE, TASK_TEXT, dropLoop, goalAction, goalBoxes, goalRunEnded, goalTask, goalsInOrder, goalsWaiting, loopAgents, loopOf, moveLoop,
  recoverLoops, stateWords, EXAMPLE, PICTURE_LINES, PICTURE_STOPS, livePicture, type GoalAction, type LoopEvent,
} from "../shared/workforce/goalLoop";
import { applyOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, readTeam, serializeTeam } from "../shared/workforce/team";
import { EVERYONE, crewById } from "../shared/workforce/teams";
import { updateEntries } from "../shared/workforce/update";
import type { GoalLoop, GoalState, GoalStep, Run, Team } from "../shared/workforce/types";

const sam = newMember("human", { name: "Sam", role: "Owner" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: sam.id });
const nova = newMember("agent", { name: "Nova", role: "Researcher", managerId: atlas.id });
const base = (): Team => ({ ...emptyTeam(), members: [sam, atlas, nova], coordinatorId: atlas.id, goals: [{ id: "g1", name: "Open a second shop" }] });
let n = 0;
const stamp = { at: "2026-12-29T01:00:00Z", id: () => `s${++n}` };
const start: LoopEvent = { type: "start", goal: "g1", name: "Open a second shop", agent: atlas.id };
const loopIn = (state: GoalState, more: Partial<GoalLoop> = {}): GoalLoop => ({ goal: "g1", name: "Open a second shop", agent: atlas.id, state, phase: state === "evaluating" || state === "plan" ? "evaluate" : "act", steps: [], ...more });
const step = (kind: GoalStep["kind"], text: string, i = 0): GoalStep => ({ id: `x${i}`, kind, at: "2026-12-28T01:00:00Z", text });
const act = (team: Team, action: GoalAction) => { const r = goalAction(team, action, stamp); if (!r.ok) throw new Error(r.error); return r; };
const withLoop = (loop: GoalLoop): Team => ({ ...base(), goalLoops: [loop] });

describe("spec section 36: the loop of a goal", () => {
  it("test vector: a team file without goalLoops is written exactly as before", () => {
    const text = serializeTeam(base());
    expect(text).not.toContain("goalLoops");
    expect(serializeTeam(readTeam({ ...JSON.parse(text), goalLoops: [] }))).toBe(text);
    expect(serializeTeam(readTeam(JSON.parse(text)))).toBe(text);
  });

  it("test vector: start on a goal with no loop gives goal, name, agent, evaluating, evaluate and no steps", () => {
    const loop = moveLoop(null, start, stamp)!;
    expect(loop).toEqual({ goal: "g1", name: "Open a second shop", agent: atlas.id, state: "evaluating", phase: "evaluate", steps: [] });
    expect(Object.keys(loop)).toEqual(["goal", "name", "agent", "state", "phase", "steps"]);
    const r = act(base(), { type: "start", goal: "g1", agent: atlas.id });
    expect(r.run).toBe(true);
    expect(JSON.parse(serializeTeam(r.team)).goalLoops).toEqual([{ goal: "g1", name: "Open a second shop", agent: atlas.id, state: "evaluating", phase: "evaluate", steps: [] }]);
    // The file reads back the same, and fields this app does not know are kept.
    expect(readTeam(JSON.parse(serializeTeam(r.team)))).toEqual(r.team);
    const newer = readTeam({ ...JSON.parse(serializeTeam(r.team)), goalLoops: [{ ...r.team.goalLoops![0], later: 1, steps: [{ id: "a", kind: "plan", at: "2026-12-28T01:00:00Z", text: "P", extra: true }] }] });
    expect(JSON.parse(serializeTeam(newer)).goalLoops[0]).toMatchObject({ later: 1, steps: [{ id: "a", kind: "plan", text: "P", extra: true }] });
  });

  it("test vector: from evaluating, an answer \"Plan A\" from run r1 gives plan and the plan step", () => {
    const loop = moveLoop(loopIn("evaluating"), { type: "answer", run: "r1", text: "Plan A" }, stamp)!;
    expect(loop.state).toBe("plan");
    expect(loop.steps).toHaveLength(1);
    expect(loop.steps[0]).toMatchObject({ kind: "plan", text: "Plan A", run: "r1" });
    expect(Object.keys(loop.steps[0])).toEqual(["id", "kind", "at", "text", "run"]);
  });

  it("test vector: from plan, approve gives acting; a comment gives evaluating; an empty comment changes nothing", () => {
    const approved = moveLoop(loopIn("plan"), { type: "approve" }, stamp)!;
    expect([approved.state, approved.phase, approved.steps.map((s) => [s.kind, s.text, "run" in s])]).toEqual(["acting", "act", [["approval", "", false]]]);
    expect(moveLoop(loopIn("plan"), { type: "approve", comment: " Go " }, stamp)!.steps[0].text).toBe("Go");
    const commented = moveLoop(loopIn("plan"), { type: "comment", text: "Cheaper" }, stamp)!;
    expect([commented.state, commented.phase, commented.steps.map((s) => [s.kind, s.text])]).toEqual(["evaluating", "evaluate", [["comment", "Cheaper"]]]);
    expect(moveLoop(loopIn("plan"), { type: "comment", text: "  " }, stamp)).toBeNull();
    const team = withLoop(loopIn("plan"));
    expect(goalAction(team, { type: "comment", goal: "g1", text: " " }, stamp)).toMatchObject({ ok: false });
  });

  it("test vector: from acting, an answer gives review; a failure gives problem, and trying again gives acting", () => {
    const reviewed = moveLoop(loopIn("acting"), { type: "answer", run: "r2", text: "Did it" }, stamp)!;
    expect([reviewed.state, reviewed.steps.map((s) => [s.kind, s.text, s.run])]).toEqual(["review", [["report", "Did it", "r2"]]]);
    const failed = moveLoop(loopIn("acting"), { type: "failure", run: "r3", text: "No key" }, stamp)!;
    expect([failed.state, failed.phase, failed.steps.map((s) => [s.kind, s.text, s.run])]).toEqual(["problem", "act", [["problem", "No key", "r3"]]]);
    const again = moveLoop(failed, { type: "retry" }, stamp)!;
    expect([again.state, again.phase, again.steps.length]).toEqual(["acting", "act", 1]);
    // A problem while evaluating goes back to evaluating.
    const early = moveLoop(moveLoop(loopIn("evaluating"), { type: "failure", run: "r0", text: "No key" }, stamp)!, { type: "retry" }, stamp)!;
    expect([early.state, early.phase]).toEqual(["evaluating", "evaluate"]);
  });

  it("test vector: from review, a comment gives acting; Goal reached gives reached and ticks the goal; approve changes nothing", () => {
    const on = moveLoop(loopIn("review"), { type: "comment", text: "Go on" }, stamp)!;
    expect([on.state, on.phase, on.steps[0].kind]).toEqual(["acting", "act", "comment"]);
    const again = moveLoop(loopIn("review"), { type: "replan", text: "Start over" }, stamp)!;
    expect([again.state, again.phase, again.steps[0].kind]).toEqual(["evaluating", "evaluate", "comment"]);
    expect(moveLoop(loopIn("review"), { type: "replan", text: "" }, stamp)).toBeNull();
    expect(moveLoop(loopIn("review"), { type: "approve" }, stamp)).toBeNull();
    const team = withLoop(loopIn("review"));
    const same = act(team, { type: "approve", goal: "g1" });
    expect([same.team, same.run]).toEqual([team, false]);
    const reached = act(team, { type: "reached", goal: "g1" });
    expect([reached.run, reached.team.goals![0].achieved, loopOf(reached.team, "g1")!.state, loopOf(reached.team, "g1")!.steps.map((s) => s.kind)]).toEqual([false, true, "reached", ["reached"]]);
    // Unticking the goal, or starting the loop again, does not remove steps.
    const unticked = applyOp(reached.team, { type: "goal.achieve", id: "g1", achieved: false });
    expect(unticked.ok && loopOf(unticked.team, "g1")!.steps).toHaveLength(1);
    const restarted = act(reached.team, { type: "start", goal: "g1", agent: nova.id });
    expect([restarted.run, loopOf(restarted.team, "g1")!.state, loopOf(restarted.team, "g1")!.agent, loopOf(restarted.team, "g1")!.steps.map((s) => s.kind)]).toEqual([true, "evaluating", nova.id, ["reached"]]);
  });

  it("test vector: stop from acting gives stopped; an answer that arrives afterwards changes nothing", () => {
    const stopped = moveLoop(loopIn("acting"), { type: "stop" }, stamp)!;
    expect([stopped.state, stopped.steps.map((s) => s.kind)]).toEqual(["stopped", ["stopped"]]);
    expect(moveLoop(stopped, { type: "answer", run: "r4", text: "Late" }, stamp)).toBeNull();
    expect(moveLoop(stopped, { type: "failure", run: "r4", text: "Late" }, stamp)).toBeNull();
    expect(goalRunEnded(withLoop(stopped), "g1", { id: "r4", status: "succeeded", output: "Late", error: "" }, "r4")).toBeNull();
    // An answer is also thrown away when its run is not the loop's newest.
    expect(moveLoop(loopIn("acting"), { type: "answer", run: "old", text: "Late", newest: "new" }, stamp)).toBeNull();
    expect(goalRunEnded(withLoop(loopIn("acting")), "g1", { id: "old", status: "succeeded", output: "Late", error: "" }, "new")).toBeNull();
    const kept = goalRunEnded(withLoop(loopIn("acting")), "g1", { id: "new", status: "failed", output: "", error: "No key" }, "new", stamp)!;
    expect([loopOf(kept, "g1")!.state, loopOf(kept, "g1")!.steps[0].text]).toEqual(["problem", "No key"]);
    // Stop and start are only for the states the table names.
    expect(moveLoop(stopped, { type: "stop" }, stamp)).toBeNull();
    expect(moveLoop(loopIn("reached"), { type: "stop" }, stamp)).toBeNull();
    expect(moveLoop(loopIn("plan"), start, stamp)).toBeNull();
    for (const s of ["evaluating", "acting", "stopped", "reached"] as const) expect(moveLoop(loopIn(s), { type: "reached" }, stamp)).toBeNull();
    for (const s of ["plan", "review", "problem"] as const) expect(moveLoop(loopIn(s), { type: "reached" }, stamp)!.state).toBe("reached");
    for (const s of ["plan", "review", "stopped", "reached"] as const) expect(moveLoop(loopIn(s), { type: "answer", run: "r", text: "x" }, stamp)).toBeNull();
    expect(moveLoop(loopIn("acting"), { type: "comment", text: "x" }, stamp)).toBeNull();
    expect(moveLoop(loopIn("plan"), { type: "retry" }, stamp)).toBeNull();
  });

  it("keeps the limits: a comment of 4 000 characters, a step of 8 000, the newest 200 steps", () => {
    expect(moveLoop(loopIn("plan"), { type: "comment", text: "c".repeat(5000) }, stamp)!.steps[0].text).toHaveLength(4000);
    expect(moveLoop(loopIn("evaluating"), { type: "answer", run: "r", text: "p".repeat(GOAL_STEP_MAX + 5) }, stamp)!.steps[0].text).toHaveLength(8000);
    const full = loopIn("evaluating", { steps: Array.from({ length: GOAL_STEPS_MAX }, (_, i) => step("comment", `c${i}`, i)) });
    const next = moveLoop(full, { type: "answer", run: "r", text: "Plan" }, stamp)!;
    expect([next.steps.length, next.steps[0].text, next.steps.at(-1)!.text]).toEqual([200, "c1", "Plan"]);
  });

  it("removing a goal removes its loop, and a loop without an active agent cannot start a run", () => {
    const team = withLoop(loopIn("plan"));
    const gone = applyOp(team, { type: "goal.delete", id: "g1" });
    expect(gone.ok && "goalLoops" in gone.team).toBe(false);
    expect(dropLoop(team, "other").goalLoops).toHaveLength(1);
    expect(goalAction(team, { type: "approve", goal: "nope" })).toEqual({ ok: false, error: "That goal no longer exists." });
    const off: Team = { ...team, members: team.members.map((m) => (m.id === atlas.id ? { ...m, enabled: false } : m)) };
    for (const action of [{ type: "approve", goal: "g1" }, { type: "comment", goal: "g1", text: "Cheaper" }] as const) expect(goalAction(off, action)).toEqual({ ok: false, error: CHOOSE_AGENT });
    expect(goalAction({ ...off, goalLoops: [loopIn("problem")] }, { type: "retry", goal: "g1" })).toEqual({ ok: false, error: CHOOSE_AGENT });
    expect(goalAction({ ...off, goalLoops: [loopIn("review")] }, { type: "replan", goal: "g1", text: "Again" })).toEqual({ ok: false, error: CHOOSE_AGENT });
    expect(goalAction(base(), { type: "start", goal: "g1", agent: sam.id })).toEqual({ ok: false, error: CHOOSE_AGENT });
    expect(goalAction(base(), { type: "start", goal: "g1", agent: "gone" })).toEqual({ ok: false, error: CHOOSE_AGENT });
    // Reached and stop need no agent.
    expect(goalAction(off, { type: "reached", goal: "g1" })).toMatchObject({ ok: true, run: false });
    expect(goalAction(off, { type: "stop", goal: "g1" })).toMatchObject({ ok: true, run: false });
    // The CEO can change the agent in any state that is not evaluating or acting.
    expect(loopOf(act(off, { type: "agent", goal: "g1", agent: nova.id }).team, "g1")!.agent).toBe(nova.id);
    expect(goalAction(withLoop(loopIn("acting")), { type: "agent", goal: "g1", agent: nova.id })).toMatchObject({ ok: false });
    expect(goalAction(team, { type: "agent", goal: "g1", agent: sam.id })).toEqual({ ok: false, error: CHOOSE_AGENT });
    // The loop carries the name the goal has when a run starts.
    const renamed = applyOp(team, { type: "goal.save", goal: { id: "g1", name: "Open a second kite shop" } });
    expect(renamed.ok && loopOf(renamed.team, "g1")!.name).toBe("Open a second shop");
    expect(renamed.ok && loopOf(act(renamed.team, { type: "approve", goal: "g1" }).team, "g1")!.name).toBe("Open a second kite shop");
  });

  it("a loop found in evaluating or acting with no run going becomes a problem when the app opens", () => {
    const team: Team = { ...base(), goals: [{ id: "g1", name: "A" }, { id: "g2", name: "B" }, { id: "g3", name: "C" }], goalLoops: [loopIn("acting"), loopIn("plan", { goal: "g2" }), loopIn("evaluating", { goal: "g3" })] };
    const next = recoverLoops(team, (id) => id === "g3", stamp)!;
    expect(next.goalLoops!.map((l) => [l.state, l.phase, l.steps.map((s) => [s.kind, s.text, "run" in s])])).toEqual([["problem", "act", [["problem", APP_CLOSED, false]]], ["plan", "evaluate", []], ["evaluating", "evaluate", []]]);
    expect(APP_CLOSED).toBe("The app closed before the agent finished.");
    expect(recoverLoops(next, (id) => id === "g3")).toBeNull();
    expect(recoverLoops(base())).toBeNull();
  });
});

describe("spec section 36: the task the agent gets", () => {
  it("has the two first lines and instructions of the spec", () => {
    expect(TASK_LINE).toEqual({ evaluate: "GOAL LOOP — EVALUATE AND PLAN", act: "GOAL LOOP — ACT AND REPORT" });
    expect(TASK_TEXT.evaluate).toBe("Evaluate this company goal and recommend a plan. Do not act on it yet: the CEO must approve the plan first. Answer with these headings: Evaluation (is the goal clear, measurable and reachable, and what is missing), Where we stand, Recommended plan (numbered steps, each with who does it and by when), What I need from the CEO, How we will know the goal is reached.");
    expect(TASK_TEXT.act).toBe("The CEO approved the plan for this company goal. Do the next part of it now with your tools and your team, as far as you can in one run. Answer with these headings: What I did, Results, What is left, Is the goal reached (yes or no, and why), What I need from the CEO.");
  });

  it("test vector: the evaluate task with no steps is the first line, the instruction and the goal, with no history heading", () => {
    const task = goalTask("evaluate", "Open a second shop");
    expect(task).toBe(`GOAL LOOP — EVALUATE AND PLAN\n${TASK_TEXT.evaluate}\n\nGoal: Open a second shop`);
    expect(task).not.toContain(HISTORY);
    expect(goalTask("act", "Open a second shop").startsWith(`GOAL LOOP — ACT AND REPORT\n${TASK_TEXT.act}\n\nGoal: Open a second shop`)).toBe(true);
  });

  it("test vector: with the steps plan \"P\" and comment \"Cheaper\" it has both blocks and ends with the CEO's newest comment", () => {
    const task = goalTask("evaluate", "Open a second shop", [step("plan", "P", 1), step("comment", "Cheaper", 2)]);
    expect(task.split("\n\n").slice(2)).toEqual(["History of this goal, oldest first:", "[plan] P", "[comment] Cheaper", "The CEO's newest comment, which you must follow: Cheaper"]);
    expect(task.endsWith("The CEO's newest comment, which you must follow: Cheaper")).toBe(true);
    // An approval with no comment is the kind alone, and only a newest comment ends the task.
    const acting = goalTask("act", "Open a second shop", [step("plan", "P", 1), step("comment", "Cheaper", 2), step("plan", "P2", 3), step("approval", "", 4)]);
    expect(acting.split("\n\n").slice(3)).toEqual(["[plan] P", "[comment] Cheaper", "[plan] P2", "[approval]"]);
    expect(goalTask("act", "G", [step("approval", "Go", 1)]).endsWith("[approval] Go")).toBe(true);
  });

  it("test vector: with 15 steps the task has (3 earlier steps left out) and 12 blocks", () => {
    const steps = Array.from({ length: 15 }, (_, i) => step(i % 2 ? "report" : "comment", `t${i}`, i));
    const parts = goalTask("act", "Open a second shop", steps).split("\n\n");
    expect(parts[2]).toBe("History of this goal, oldest first:\n(3 earlier steps left out)");
    const blocks = parts.filter((p) => /^\[(comment|report)\]/.test(p));
    expect([blocks.length, blocks[0], blocks[11]]).toEqual([12, "[report] t3", "[comment] t14"]);
    // Each block is cut at 2 000 characters.
    expect(goalTask("act", "G", [step("report", "r".repeat(3000), 1)]).split("\n\n")[3]).toHaveLength("[report] ".length + 2000);
  });
});

describe("spec section 36: what the page and the sidebar show", () => {
  it("test vector: the boxes", () => {
    const marks = (loop: Parameters<typeof goalBoxes>[0]) => goalBoxes(loop).map((b) => b.mark);
    expect(goalBoxes(null).map((b) => b.title)).toEqual(["Goal", "Evaluate and plan", "Approve", "Act", "Review"]);
    expect(marks(loopIn("plan"))).toEqual(["none", "none", "present", "none", "none"]);
    expect(marks({ state: "problem", phase: "act" })).toEqual(["none", "none", "none", "failed", "none"]);
    expect(marks({ state: "problem", phase: "evaluate" })).toEqual(["none", "failed", "none", "none", "none"]);
    expect(marks(loopIn("reached"))).toEqual(["done", "done", "done", "done", "done"]);
    expect(marks(loopIn("evaluating"))[1]).toBe("present");
    expect(marks(loopIn("acting"))[3]).toBe("present");
    expect(marks(loopIn("review"))[4]).toBe("present");
    expect(marks(loopIn("stopped"))).toEqual(["none", "none", "none", "none", "none"]);
    expect(marks(null)).toEqual(["none", "none", "none", "none", "none"]);
  });

  it("test vector: two goals in plan and review and one in acting give the sidebar count 2", () => {
    const loops = [loopIn("plan", { goal: "a" }), loopIn("review", { goal: "b" }), loopIn("acting", { goal: "c" })];
    expect(goalsWaiting(loops)).toBe(2);
    expect(goalsWaiting([...loops, loopIn("problem", { goal: "d" })])).toBe(3);
    // A loop whose goal this app does not have is kept in the file and not counted.
    expect(goalsWaiting(loops, [{ id: "a" }])).toBe(1);
    expect(goalsWaiting(undefined)).toBe(0);
  });

  it("says the state in words, lists reached goals last, and offers the active agents with the coordinator first", () => {
    expect([null, ...(["evaluating", "plan", "acting", "review", "problem", "reached", "stopped"] as const).map((s) => loopIn(s))].map(stateWords))
      .toEqual(["Not started", "Agent is evaluating", "Plan waits for your approval", "Agent is working", "Report waits for your review", "Problem", "Reached", "Stopped"]);
    expect(goalsInOrder([{ id: "a", achieved: true as const }, { id: "b" }, { id: "c" }]).map((g) => g.id)).toEqual(["b", "c", "a"]);
    const team: Team = { ...base(), members: [sam, nova, atlas, newMember("agent", { name: "Off", enabled: false })] };
    expect(loopAgents(team, atlas.id).map((m) => m.name)).toEqual(["Atlas", "Nova"]);
  });

  it("test vector: the loop picture follows a loop, and plays the example when there is none", () => {
    expect(livePicture(null)).toBeNull();
    expect(livePicture(loopIn("stopped"))).toBeNull();
    const at = (loop: GoalLoop) => { const p = livePicture(loop)!; return [p.stop, p.round, p.mark]; };
    const report = [step("report", "Did it")];
    expect(at(loopIn("evaluating"))).toEqual([1, 1, "working"]);
    expect(at(loopIn("plan"))).toEqual([2, 1, "waiting"]);
    expect(at(loopIn("problem", { phase: "act" }))).toEqual([3, 1, "failed"]);
    expect(at(loopIn("problem", { phase: "evaluate" }))).toEqual([1, 1, "failed"]);
    expect(at(loopIn("review", { steps: report }))).toEqual([4, 1, "waiting"]);
    expect(at(loopIn("acting", { steps: report }))).toEqual([3, 2, "working"]);
    expect(at(loopIn("reached"))).toEqual([5, 1, "reached"]);
    expect(PICTURE_STOPS).toHaveLength(6);
    expect(EXAMPLE).toHaveLength(10);
    // Every beat is reached along a line that is drawn.
    for (let i = 1; i < EXAMPLE.length; i++) expect(PICTURE_LINES).toContainEqual([EXAMPLE[i - 1].stop, EXAMPLE[i].stop]);
  });

  it("a run with the origin goal is an entry of CEO Update titled Goal: <name>, and the prompt is as before", () => {
    const run: Run = { id: "r1", parentRunId: null, memberId: atlas.id, origin: "goal", input: goalTask("evaluate", "Open a second shop"), output: "Plan A", status: "succeeded", error: "", steps: [], startedAt: "2026-12-29T01:00:00Z", endedAt: "2026-12-29T01:01:00Z", goal: "g1", goalName: "Open a second shop" };
    expect(updateEntries([run]).map((e) => [e.title, e.kind, e.problem])).toEqual([["Goal: Open a second shop", "task", false]]);
    const { goalName: _name, ...older } = run;
    expect(updateEntries([older])[0].title).toBe("Goal: Open a second shop");
    // The loops are never part of a prompt: it names the goals as before.
    const prompt = (team: Team) => systemPrompt(team, atlas, new Date("2026-12-29T01:00:00Z"), { crew: crewById(team, EVERYONE), mode: "hub" }, { request: "", diary: [] });
    const withLoops = withLoop(loopIn("plan", { steps: [step("plan", "SECRET PLAN TEXT", 1)] }));
    expect(prompt(withLoops)).toBe(prompt(base()));
  });
});
