// Spec section 22: a task as numbered steps, its one line, and where a team stands in the live view.
import { describe, expect, it } from "vitest";
import { STEP_STATE, castOf, execStatus, execSteps, filterTasks, layoutOf, ringPlan, stepLine, toolsLine } from "../shared/workforce/steps";
import { newCard, newMember, emptyTeam } from "../shared/workforce/team";
import { STOPPED, type Run, type RunStep, type Team } from "../shared/workforce/types";

const atlas = newMember("agent", { name: "Atlas" }), nova = newMember("agent", { name: "Nova", managerId: atlas.id }), quill = newMember("agent", { name: "Quill", managerId: atlas.id });
const sam = newMember("human", { name: "Sam" });
const name = (id: string) => [atlas, nova, quill, sam].find((m) => m.id === id)?.name ?? "?";
const tool = (title: string): RunStep => ({ kind: "tool", title, detail: "", at: "2026-12-28T01:00:05.000Z" });
let n = 0;
const run = (patch: Partial<Run> = {}): Run => ({
  id: `r${++n}`, parentRunId: null, memberId: atlas.id, origin: "task", input: "Plan the launch", output: "", status: "running", error: "", steps: [],
  startedAt: "2026-12-28T01:00:00.000Z", endedAt: null, ...patch,
});
const done = { status: "succeeded" as const, endedAt: "2026-12-28T01:02:00.000Z" };

describe("spec section 22: executions as steps", () => {
  it("names the four states of a task", () => {
    expect([run(), run({ ...done }), run({ status: "failed", error: "No key" }), run({ status: "failed", error: STOPPED })].map(execStatus)).toEqual(["running", "completed", "failed", "stopped"]);
  });

  it("a finished task: it comes in, each hand-over, each answer, and the final answer, numbered from 1", () => {
    const top = run({ ...done, output: "The plan.", steps: [tool("planner_list")] });
    const a = run({ parentRunId: top.id, memberId: nova.id, origin: "delegate", input: "Research otters", output: "Otters hold hands.", ...done, startedAt: "2026-12-28T01:00:10.000Z", endedAt: "2026-12-28T01:00:40.000Z", steps: [tool("web_search"), tool("web_search"), tool("board_add")] });
    const b = run({ parentRunId: top.id, memberId: quill.id, origin: "delegate", input: "Write the copy", output: "Copy.", ...done, startedAt: "2026-12-28T01:00:50.000Z", endedAt: "2026-12-28T01:01:30.000Z" });
    const steps = execSteps([b, a, top], top, sam.id, name);
    expect(steps.map((s) => [s.n, s.title, name(s.memberId ?? ""), s.state])).toEqual([
      [1, "Task comes in", "Sam", "done"], [2, "Asked Nova", "Atlas", "done"], [3, "Nova answered", "Nova", "done"], [4, "Asked Quill", "Atlas", "done"], [5, "Quill answered", "Quill", "done"], [6, "Final answer", "Atlas", "done"],
    ]);
    expect(steps[2]).toMatchObject({ detail: "2 tools: web_search, board_add", bad: false, at: "2026-12-28T01:00:40.000Z", asked: "Research otters", answered: "Otters hold hands.", runId: a.id });
    expect(steps[4].detail).toBe("No tools");
    expect(steps[5]).toMatchObject({ detail: "1 tool: planner_list", asked: "Plan the launch", answered: "The plan.", at: "2026-12-28T01:02:00.000Z" });
    expect(stepLine(steps)).toBe("All steps done");
    // "Processing" is the word of a workflow's Execution tab alone.
    expect(STEP_STATE.running).toBe("Running");
    expect(toolsLine(top)).toBe("1 tool: planner_list");
  });

  it("a running task is at its running step, and its final answer is not reached while a hand-over is running", () => {
    const top = run();
    expect(execSteps([top], top, null, name).map((s) => [s.title, s.state, s.at])).toEqual([["Task comes in", "done", top.startedAt], ["Final answer", "running", null]]);
    expect(stepLine(execSteps([top], top, null, name))).toBe("Now at: Final answer");
    const child = run({ parentRunId: top.id, memberId: nova.id, origin: "delegate" });
    const steps = execSteps([child, top], top, null, name);
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "running", "unreached"]);
    expect(steps[0].memberId).toBeNull();
    expect(stepLine(steps)).toBe("Now at: Nova answered");
    // The hand-over is back: the first agent is writing its answer.
    const back = execSteps([{ ...child, ...done }, top], top, null, name);
    expect(back.map((s) => s.state)).toEqual(["done", "done", "done", "running"]);
    expect(stepLine(back)).toBe("Now at: Final answer");
  });

  it("a failed task has its issue at the step that failed, with the error", () => {
    const top = run({ status: "failed", error: "Nova could not finish.", endedAt: "2026-12-28T01:01:00.000Z" });
    const child = run({ parentRunId: top.id, memberId: nova.id, origin: "delegate", status: "failed", error: "OpenAI 500: upstream is down", endedAt: "2026-12-28T01:00:30.000Z" });
    const steps = execSteps([child, top], top, null, name);
    expect(steps.map((s) => [s.title, s.state, s.bad])).toEqual([["Task comes in", "done", false], ["Asked Nova", "done", false], ["Nova answered", "failed", true], ["Final answer", "failed", true]]);
    expect(steps[2].detail).toBe("OpenAI 500: upstream is down");
    expect(stepLine(steps)).toBe("Issue at: Nova answered");
    // A hand-over failed and the first agent still answered: the issue is still shown.
    const ok: Run = { ...top, status: "succeeded", error: "", output: "Done without Nova." };
    const saved = execSteps([child, ok], ok, null, name);
    expect(saved.map((s) => s.state)).toEqual(["done", "done", "failed", "done"]);
    expect(stepLine(saved)).toBe("Issue at: Nova answered");
    // Failed on its own: the issue is at the answer it never gave.
    const alone = run({ status: "failed", error: "No key" });
    expect(stepLine(execSteps([alone], alone, null, name))).toBe("Issue at: Final answer");
    expect(execSteps([alone], alone, null, name)[1]).toMatchObject({ state: "failed", detail: "No key", bad: true, answered: "No key" });
  });

  it("filters the tasks by state and by every word of the search", () => {
    const a = run({ ...done, output: "Otters hold hands." }), b = run({ input: "Count the kites" }), c = run({ status: "failed", error: "No key", memberId: nova.id }), d = run({ status: "failed", error: STOPPED });
    const words = (r: Run) => name(r.memberId);
    const ids = (show: Parameters<typeof filterTasks>[1], q = "") => filterTasks([a, b, c, d], show, q, words).map((r) => r.id);
    expect(ids("all")).toEqual([a.id, b.id, c.id, d.id]);
    expect(ids("running")).toEqual([b.id]);
    expect(ids("completed")).toEqual([a.id]);
    expect(ids("failed")).toEqual([c.id, d.id]);
    expect(ids("all", "otters HANDS")).toEqual([a.id]);
    expect(ids("all", "nova")).toEqual([c.id]);
    expect(ids("running", "otters")).toEqual([]);
  });
});

describe("spec section 22: a team in motion", () => {
  const crewId = "11111111-1111-4111-8111-111111111111";
  const team = (mode: "hub" | "a2a" | "kanban"): Team => ({ ...emptyTeam(), members: [sam, { ...atlas, managerId: sam.id }, nova, quill], teams: [{ id: crewId, name: "Launch crew", memberIds: [nova.id, quill.id, atlas.id], mode }] });

  it("draws Everyone as the org chart, and a team by the structure of the task", () => {
    expect(layoutOf(team("hub"), undefined).layout).toBe("chart");
    expect(layoutOf(team("a2a"), run()).layout).toBe("chart");
    expect(layoutOf(team("hub"), run({ teamId: crewId }))).toMatchObject({ layout: "hub", crew: { name: "Launch crew" } });
    expect(layoutOf(team("a2a"), run({ teamId: crewId })).layout).toBe("a2a");
    // A structure named for this task alone wins over the team's own, and a card's run is the board.
    expect(layoutOf(team("hub"), run({ teamId: crewId, mode: "a2a" })).layout).toBe("a2a");
    expect(layoutOf(team("hub"), run({ teamId: crewId, origin: "card" })).layout).toBe("kanban");
    expect(layoutOf(team("kanban"), run({ teamId: crewId })).layout).toBe("kanban");
    // One agent alone, and a team that is gone, are drawn on the chart.
    expect(layoutOf(team("a2a"), run({ teamId: crewId, direct: true })).layout).toBe("chart");
    expect(layoutOf(team("a2a"), run({ teamId: "gone" })).layout).toBe("chart");
  });

  it("hub: the lead in the middle and the others on a ring; A2A: everyone on the circle", () => {
    const hub = ringPlan([atlas, nova, quill, sam], atlas.id);
    expect(hub.map((s) => [s.member.name, s.x, s.y])).toEqual([["Atlas", 0, 0], ["Nova", 0, -1], ["Quill", 0.866, 0.5], ["Sam", -0.866, 0.5]]);
    const circle = ringPlan([atlas, nova, quill, sam], null);
    expect(circle.map((s) => [s.member.name, s.x, s.y])).toEqual([["Atlas", 0, -1], ["Nova", 1, 0], ["Quill", 0, 1], ["Sam", -1, 0]]);
    for (const s of circle) expect(Math.hypot(s.x, s.y)).toBeCloseTo(1, 2);
    expect(ringPlan([atlas], atlas.id)).toEqual([{ member: atlas, x: 0, y: 0 }]);
    expect(ringPlan([], null)).toEqual([]);
  });

  it("shows the team's members that are on, and anyone else who took part", () => {
    const t = team("hub");
    const off: Team = { ...t, members: t.members.map((m) => (m.id === quill.id ? { ...m, enabled: false } : m)) };
    const crew = layoutOf(off, run({ teamId: crewId })).crew;
    expect(castOf(off, crew, []).map((m) => m.name)).toEqual(["Atlas", "Nova"]);
    expect(castOf(off, crew, [run({ memberId: quill.id }), run({ memberId: sam.id, origin: "review" })]).map((m) => m.name)).toEqual(["Atlas", "Nova", "Quill"]);
    expect(newCard().status).toBe("triage");
  });
});
