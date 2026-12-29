// Spec section 27: a scheduled job as a workflow, and its executions.
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { cronWords, scheduleWords } from "../shared/workforce/schedule";
import { emptyTeam, newMember, newSchedule } from "../shared/workforce/team";
import { STOPPED, type Run, type Team } from "../shared/workforce/types";
import { updateEntries } from "../shared/workforce/update";
import { flowBoxes, flowSteps, flowSummary, jobRuns, jobShows, startedBy } from "../shared/workforce/workflow";

const run = (more: Partial<Run> = {}): Run => ({ id: crypto.randomUUID(), parentRunId: null, memberId: "m", origin: "schedule", input: "Do it", output: "", status: "running", error: "", steps: [], startedAt: "2026-12-28T01:00:00.000Z", endedAt: null, job: "j1", ...more });
const done = { status: "succeeded" as const, endedAt: "2026-12-28T01:02:00.000Z" };
const marks = (prompt: string, last?: Run) => flowBoxes({ prompt }, "Nova", "Every day at 07:00", "Next run tomorrow 07:00", last).map((b) => [b.title, b.mark]);

describe("spec section 27: agentic workflows", () => {
  const WITH_STEPS = "Write the report.\n\nSteps:\n1. Read the data. Use the table.\n   - Not the web.\n2) Pick three: the best ones.\n";
  it("test vector: numbered lines are the steps, with their points, and the first sentence is the line under the title", () => {
    expect(flowSteps(WITH_STEPS, "Nova")).toEqual([{ title: "Read the data", points: ["Use the table.", "Not the web."] }, { title: "Pick three", points: ["the best ones."] }]);
    expect(flowSummary(WITH_STEPS)).toBe("Write the report.");
  });

  it("test vector: instructions without numbered lines give one box with their lines as points", () => {
    expect(flowSteps("Check the inbox.\nTell me what is urgent.", "Nova")).toEqual([{ title: "Nova does the work", points: ["Check the inbox.", "Tell me what is urgent."] }]);
    expect(flowSteps("a\n\nb\nc\nd", "Nova")[0].points).toEqual(["a", "b", "c"]);
    expect(flowSummary("Check the inbox and sort it\nThen stop.")).toBe("Check the inbox and sort it");
  });

  it("cuts a title to 60 characters, a point to 140, and keeps 4 points", () => {
    const [s] = flowSteps(`1. ${"t".repeat(80)}\n${["a", "b", "c", "d", "e"].map((p) => `- ${p.repeat(150)}`).join("\n")}`, "Nova");
    expect(s.title.length).toBe(60);
    expect(s.points.length).toBe(4);
    expect(s.points[0].length).toBe(140);
    expect(flowSteps("10) Tenth step", "Nova")).toEqual([{ title: "Tenth step", points: [] }]);
  });

  it("the boxes are Trigger, the steps with the agent as their tag, and Report to the CEO", () => {
    const boxes = flowBoxes({ prompt: WITH_STEPS }, "Nova", "Every day at 07:00", "Next run tomorrow 07:00", undefined);
    expect(boxes.map((b) => [b.kind, b.title, b.tag])).toEqual([["trigger", "Trigger", "Schedule"], ["step", "Read the data", "Nova"], ["step", "Pick three", "Nova"], ["report", "Report to the CEO", "CEO Update"]]);
    expect(boxes[0].points).toEqual(["Every day at 07:00", "Next run tomorrow 07:00"]);
    expect(boxes[3].points).toEqual(["The answer appears in CEO Update"]);
    expect(flowBoxes({ prompt: "x" }, "Nova", "", "", undefined, true).at(-1)!.points).toEqual(["The answer appears in CEO Update", "It is sent to the CEO's phone"]);
    expect(boxes.every((b) => b.mark === "none")).toBe(true);
  });

  it("after the last run each box carries its mark", () => {
    expect(marks(WITH_STEPS, run())).toEqual([["Trigger", "done"], ["Read the data", "running"], ["Pick three", "running"], ["Report to the CEO", "none"]]);
    expect(marks(WITH_STEPS, run({ ...done, output: "Three picks." }))).toEqual([["Trigger", "done"], ["Read the data", "done"], ["Pick three", "done"], ["Report to the CEO", "done"]]);
    expect(marks(WITH_STEPS, run({ ...done, output: "[SILENT] nothing new" })).at(-1)).toEqual(["Report to the CEO", "none"]);
    expect(marks(WITH_STEPS, run({ status: "failed", error: "No key" }))).toEqual([["Trigger", "done"], ["Read the data", "failed"], ["Pick three", "none"], ["Report to the CEO", "none"]]);
  });

  it("the Trigger box says the times in words", () => {
    expect(["0 7 * * *", "*/5 * * * *", "0 */2 * * *", "0 9 * * 2", "30 8 * * 1-5", "0 9 1 * *", "0 9 1 1 *", "bad"].map(cronWords)).toEqual([
      "Every day at 7:00", "Every 5 minutes", "Every 2 hours", "Every Tuesday at 9:00", "Monday to Friday at 8:30", "On day 1 of every month at 9:00", "At 0 9 1 1 *", "At bad"]);
    const job = newSchedule();
    expect(scheduleWords({ ...job, kind: "daily", time: "07:00" })).toBe("Every day at 7:00");
    expect(scheduleWords({ ...job, kind: "weekly", time: "08:30", weekdays: [5, 1, 2, 3, 4] })).toBe("Monday to Friday at 8:30");
    expect(scheduleWords({ ...job, kind: "weekly", time: "09:00", weekdays: [2] })).toBe("Every Tuesday at 9:00");
    expect(scheduleWords({ ...job, kind: "interval", everyMinutes: 120 })).toBe("Every 2 hours");
    expect(scheduleWords({ ...job, kind: "interval", everyMinutes: 5 })).toBe("Every 5 minutes");
  });

  it("a run records the id of its job, and the Execution tab lists that job's runs alone", () => {
    const a = run({ ...done, output: "ok", startedAt: "2026-12-28T01:00:00.000Z" }), b = run({ origin: "jobnow", startedAt: "2026-12-28T03:00:00.000Z" }), other = run({ job: "j2" }), plain = run({ job: undefined });
    const child = run({ parentRunId: a.id });
    expect(jobRuns([a, other, plain, child, b], "j1").map((r) => r.id)).toEqual([b.id, a.id]);
    expect([startedBy(a), startedBy(b)]).toEqual(["Started by: Schedule", "Started by: Run now"]);
    const failed = run({ status: "failed", error: "No key" }), stopped = run({ status: "failed", error: STOPPED });
    const count = (show: Parameters<typeof jobShows>[1]) => [a, b, failed, stopped].filter((r) => jobShows(r, show)).length;
    expect([count("all"), count("completed"), count("processing"), count("failed"), count("stopped")]).toEqual([4, 1, 1, 1, 1]);
    // CEO Update names the job as it is called now, else as it was called when it ran.
    expect(updateEntries([{ ...a, jobName: "Old name" }], (id) => (id === "j1" ? { name: "Morning brief" } : undefined))[0]).toMatchObject({ kind: "report", source: "Morning brief" });
    expect(updateEntries([{ ...a, jobName: "Old name" }])[0].source).toBe("Old name");
  });

  it("Workflow updated is when the instructions or the times last changed", () => {
    const nova = newMember("agent", { name: "Nova" });
    const team: Team = { ...emptyTeam(), members: [newMember("human", { name: "Sam" }), nova] };
    const job = { ...newSchedule(), name: "Brief", prompt: "Say hello.", kind: "daily" as const, time: "07:00" };
    const save = (t: Team, s: typeof job) => { const r = applyOp(t, { type: "schedule.save", memberId: nova.id, schedule: s }); if (!r.ok) throw new Error(r.error); return r.team; };
    const first = save(team, job);
    const saved = () => first.members[1].schedules[0];
    expect(Date.parse(saved().changedAt!)).not.toBeNaN();
    // A new name or a switch does not move it; new instructions do.
    const renamed = save({ ...first, members: first.members.map((m) => ({ ...m, schedules: m.schedules.map((s) => ({ ...s, changedAt: "2026-01-01T00:00:00.000Z" })) })) }, { ...job, name: "Morning brief", enabled: false });
    expect(renamed.members[1].schedules[0].changedAt).toBe("2026-01-01T00:00:00.000Z");
    const rewritten = save(renamed, { ...job, prompt: "Say good morning." });
    expect(rewritten.members[1].schedules[0].changedAt).not.toBe("2026-01-01T00:00:00.000Z");
  });
});
