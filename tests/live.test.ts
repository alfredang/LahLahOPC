// The Live team view: states, order of events and the layout, worked out from run records.
import { describe, expect, it } from "vitest";
import { activity, bossOf, botStatus, floorPlan, flow, runTree } from "../shared/workforce/live";
import { newMember } from "../shared/workforce/team";
import type { Run } from "../shared/workforce/types";

const run = (id: string, memberId: string, parentRunId: string | null, patch: Partial<Run> = {}): Run => ({
  id, memberId, parentRunId, origin: parentRunId ? "delegate" : "task", input: `task ${id}`, output: "", status: "running", error: "", steps: [], startedAt: "2026-12-27T07:00:00Z", endedAt: null, ...patch,
});
const step = (kind: "tool" | "handoff" | "note", title: string) => ({ at: "2026-12-27T07:00:00Z", kind, title, detail: "" });
const done = { status: "succeeded" as const, endedAt: "2026-12-27T07:00:05Z" };

describe("live team", () => {
  // Atlas → Muse → Quill, as the app holds them: newest first, all in the same second.
  const live = [run("c", "quill", "r"), run("r", "muse", "d"), run("d", "atlas", null)];

  it("shows who works and who waits for whom, through every layer", () => {
    const tree = runTree(live, live[2]);
    expect(tree.map((r) => r.id)).toEqual(["d", "r", "c"]);
    expect(botStatus("atlas", tree, live)).toMatchObject({ state: "waiting", waitingFor: "muse" });
    expect(botStatus("muse", tree, live)).toMatchObject({ state: "waiting", waitingFor: "quill" });
    expect(botStatus("quill", tree, live)).toMatchObject({ state: "thinking" });
    expect(botStatus("ledger", tree, live)).toEqual({ state: "idle", run: null, waitingFor: null });
  });
  it("shows an agent asked twice as working again, a failure as failed, and work on another task", () => {
    const runs = [run("n2", "nova", "d"), run("n1", "nova", "d", { ...done }), run("e", "echo", "d", { status: "failed", error: "no key" }), run("d", "atlas", null), run("x", "mercury", null)];
    const tree = runTree(runs, runs[3]);
    expect(botStatus("nova", tree, runs)).toMatchObject({ state: "thinking", run: { id: "n2" } });
    expect(botStatus("echo", tree, runs).state).toBe("failed");
    expect(botStatus("mercury", tree, runs).state).toBe("thinking");
  });
  it("tells the story in order, each hand-off once", () => {
    const runs = [
      run("m", "ledger", "d", { ...done }), run("r", "muse", "d", { ...done, steps: [step("tool", "planner_list")] }),
      run("d", "atlas", null, { ...done, steps: [step("note", "Saved to memory"), step("handoff", "Delegated to muse"), step("handoff", "Delegated to You"), step("handoff", "Delegated to ledger")] }),
    ];
    expect(activity(runs, runs[2], (id) => id).map((a) => `${a.memberId} ${a.kind} ${a.text}`.trim())).toEqual([
      "atlas start", "atlas step Saved to memory", "muse start", "muse step planner_list", "muse done", "atlas step Delegated to You", "ledger start", "ledger done", "atlas done",
    ]);
  });
  it("keeps the order after a member is renamed", () => {
    const runs = [run("r", "huat", "d", { ...done }), run("d", "long", null, { ...done, steps: [step("handoff", "Delegated to Old name")].map((s) => ({ ...s, at: "2026-12-27T07:00:05Z" })) })];
    expect(activity(runs, runs[1], (id) => id).map((a) => `${a.memberId} ${a.kind} ${a.fromId}`)).toEqual(["long start null", "huat start long", "huat done long", "long done null"]);
  });
  it("sends every answer back to the agent that asked, layer by layer, and the last one to the person", () => {
    const line = (runs: Run[], top: Run) => flow(runs, top, "you").map((s) => `${s.kind} ${s.from}>${s.to} ${s.state}`);
    expect(line(live, live[2])).toEqual(["task you>atlas done", "ask atlas>muse done", "ask muse>quill done", "back quill>muse running", "back muse>atlas running", "answer atlas>you running"]);
    const after = [run("e", "echo", "d", { status: "failed" }), run("c", "quill", "r", done), run("r", "muse", "d", done), run("d", "atlas", null, done)];
    expect(line(after, after[3])).toEqual(["task you>atlas done", "ask atlas>muse done", "ask muse>quill done", "back quill>muse done", "back muse>atlas done", "ask atlas>echo done", "back echo>atlas failed", "answer atlas>you done"]);
    const you = newMember("human", { name: "You" }), atlas = newMember("agent", { name: "Atlas", managerId: you.id }), nova = newMember("agent", { name: "Nova", managerId: atlas.id });
    expect([bossOf([you, atlas, nova], run("x", atlas.id, null)), bossOf([you, atlas, nova], run("x", nova.id, null))]).toEqual([you.id, null]);
  });
  it("lays the chart out in layers, and a hidden manager's reports hang from the next one up", () => {
    const you = newMember("human", { name: "You" });
    const atlas = newMember("agent", { name: "Atlas", managerId: you.id });
    const muse = newMember("agent", { name: "Muse", managerId: atlas.id });
    const quill = newMember("agent", { name: "Quill", managerId: muse.id });
    const pixel = newMember("agent", { name: "Pixel", managerId: muse.id });
    const mercury = newMember("agent", { name: "Mercury", managerId: atlas.id });
    const all = [you, atlas, muse, quill, pixel, mercury];
    const plan = floorPlan(all, () => true);
    expect([plan.layers, plan.slots]).toEqual([4, 3]);
    expect(Object.fromEntries(plan.spots.map((s) => [s.member.name, [s.layer, s.x]]))).toEqual({ Quill: [3, 0.5], Pixel: [3, 1.5], Muse: [2, 1], Mercury: [2, 2.5], Atlas: [1, 1.75], You: [0, 1.75] });
    const without = floorPlan(all, (m) => m !== muse);
    expect(without.spots.find((s) => s.member === quill)).toMatchObject({ layer: 2, managerId: atlas.id });
  });
});
