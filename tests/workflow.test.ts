// Spec sections 27 and 40: a scheduled job as a flowchart, and its executions with the workflow's own steps.
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { cronWords, scheduleWords } from "../shared/workforce/schedule";
import { emptyTeam, newMember, newSchedule } from "../shared/workforce/team";
import { STOPPED, type Run, type Team } from "../shared/workforce/types";
import { updateEntries } from "../shared/workforce/update";
import { stepLine } from "../shared/workforce/steps";
import { flowChart, flowStart, flowSteps, flowSummary, jobRuns, jobShows, jobStatus, jobSteps, jobSummary, runLabel, runSaid, startedBy, stepPrompt, stepReport, type FlowNode } from "../shared/workforce/workflow";

const run = (more: Partial<Run> = {}): Run => ({ id: crypto.randomUUID(), parentRunId: null, memberId: "m", origin: "schedule", input: "Do it", output: "", status: "running", error: "", steps: [], startedAt: "2026-12-28T01:00:00.000Z", endedAt: null, job: "j1", ...more });
const done = { status: "succeeded" as const, endedAt: "2026-12-28T01:02:00.000Z" };
const nova = () => "Nova";
const FACTS = { agent: "Nova", times: "Every day at 07:00", next: "Next run tomorrow 07:00", device: "this PC" };
const chart = (prompt: string, last?: Run, phone = false): FlowNode[] => flowChart({ ...FACTS, prompt, phone }, last ? jobSteps([last], last, nova) : []);
/** The boxes without the decisions between them. */
const marks = (prompt: string, last?: Run) => chart(prompt, last).filter((b) => b.kind !== "decision").map((b) => [b.title, b.mark]);

describe("spec section 27: agentic workflows", () => {
  const WITH_STEPS = "Write the report.\n\nSteps:\n1. Read the data. Use the table.\n   - Not the web.\n2) Pick three: the best ones.\n";
  it("test vector: numbered lines are the steps, with their points, and the first sentence is the line under the title", () => {
    expect(flowSteps(WITH_STEPS, "Nova")).toEqual([{ title: "Read the data", points: ["Use the table.", "Not the web."], decisions: [] }, { title: "Pick three", points: ["the best ones."], decisions: [] }]);
    expect(flowSummary(WITH_STEPS)).toBe("Write the report.");
  });

  it("test vector: instructions without numbered lines give one box with their lines as points", () => {
    expect(flowSteps("Check the inbox.\nTell me what is urgent.", "Nova")).toEqual([{ title: "Nova does the work", points: ["Check the inbox.", "Tell me what is urgent."], decisions: [] }]);
    expect(flowSteps("a\n\nb\nc\nd", "Nova")[0].points).toEqual(["a", "b", "c"]);
    expect(flowSummary("Check the inbox and sort it\nThen stop.")).toBe("Check the inbox and sort it");
  });

  it("cuts a title to 60 characters, a point to 140, and keeps 4 points", () => {
    const [s] = flowSteps(`1. ${"t".repeat(80)}\n${["a", "b", "c", "d", "e"].map((p) => `- ${p.repeat(150)}`).join("\n")}`, "Nova");
    expect(s.title.length).toBe(60);
    expect(s.points.length).toBe(4);
    expect(s.points[0].length).toBe(140);
    expect(flowSteps("10) Tenth step", "Nova")).toEqual([{ title: "Tenth step", points: [], decisions: [] }]);
  });

  it("the boxes are Trigger, the steps with the agent as their tag, and Report to the CEO", () => {
    const boxes = chart(WITH_STEPS).filter((b) => b.kind !== "decision");
    expect(boxes.map((b) => [b.kind, b.title, b.tag])).toEqual([["trigger", "Trigger", "Schedule"], ["step", "Read the data", "Nova"], ["step", "Pick three", "Nova"], ["report", "Report to the CEO", "CEO Update"]]);
    expect(boxes[0].points).toEqual(["Every day at 07:00", "Next run tomorrow 07:00"]);
    expect(boxes[3].points).toEqual(["The answer appears in CEO Update"]);
    expect(chart("x", undefined, true).at(-1)!.points).toEqual(["The answer appears in CEO Update", "It is sent to the CEO's phone"]);
    expect(boxes.every((b) => b.mark === "none")).toBe(true);
  });

  it("after the last run each box carries its mark", () => {
    expect(marks(WITH_STEPS, run())).toEqual([["Trigger", "done"], ["Read the data", "running"], ["Pick three", "running"], ["Report to the CEO", "none"]]);
    expect(marks(WITH_STEPS, run({ ...done, output: "Three picks." }))).toEqual([["Trigger", "done"], ["Read the data", "done"], ["Pick three", "done"], ["Report to the CEO", "done"]]);
    expect(marks(WITH_STEPS, run({ ...done, output: "[SILENT] nothing new" })).at(-1)).toEqual(["Report to the CEO", "none"]);
    expect(marks(WITH_STEPS, run({ status: "failed", error: "No key" }))).toEqual([["Trigger", "done"], ["Read the data", "failed"], ["Pick three", "none"], ["Report to the CEO", "none"]]);
  });

  // ---- Spec section 40 ----
  const at = (s: number) => new Date(Date.parse("2026-12-28T01:00:00.000Z") + s * 1000).toISOString();
  const ABC = "1. A\n2. B\n3. C";
  const reported = (...reports: [number, string, number, string?][]) => reports.reduce((flow, [step, status, time, note]) => stepReport(flow, step, status, note ?? "", at(time))!.flow, flowStart(ABC, "Nova"));
  const states = (r: Run) => jobSteps([r], r, nova).map((s) => s.state);
  const line = (r: Run) => stepLine(jobSteps([r], r, nova), true);
  const end = { endedAt: at(90) }, ok = { ...end, status: "succeeded" as const, output: "Yes." };

  it("test vector: a title ends at a full stop that ends a word, and an If sentence is a decision", () => {
    expect(flowSteps("1. Run make.py now. If nothing waits, answer [SILENT]. Then go on.", "Nova")).toEqual([{ title: "Run make.py now", points: ["Then go on."], decisions: [{ question: "Nothing waits?", action: "Answer [SILENT]." }] }]);
    expect(flowSteps("Check the inbox.\nIf access fails, say so once.", "Nova")).toEqual([{ title: "Nova does the work", points: ["Check the inbox."], decisions: [{ question: "Access fails?", action: "Say so once." }] }]);
    const [three] = flowSteps("1. A. If a, b. If c, d. If e, f.", "Nova");
    expect([three.decisions.length, three.points]).toEqual([2, ["If e, f."]]);
    expect(flowSteps("1. Open `make.py` and **read** it", "Nova")[0].title).toBe("Open make.py and read it");
  });

  it("test vector: nothing reported", () => {
    const flow = flowStart(ABC, "Nova");
    expect(states(run({ flow }))).toEqual(["done", "running", "unreached", "unreached", "unreached"]);
    const failed = run({ flow, ...end, status: "failed", error: "No key" });
    expect(states(failed)).toEqual(["done", "failed", "unreached", "unreached", "unreached"]);
    expect(jobSteps([failed], failed, nova)[1].detail).toBe("No key");
    expect(states(run({ flow, ...ok }))).toEqual(["done", "unreported", "unreported", "unreported", "done"]);
  });

  it("test vector: A and C reported", () => {
    const flow = reported([1, "", 1], [3, "started", 20]);
    expect([flow.map((s) => s.state), flow[0].endedAt]).toEqual([["done", "waiting", "running"], at(20)]);
    expect(states(run({ flow }))).toEqual(["done", "done", "unreported", "running", "unreached"]);
    expect(line(run({ flow }))).toBe("Now at: C");
    expect(line(run({ flow, ...end, status: "failed", error: "No network" }))).toBe("Issue at: C");
    expect(line(run({ flow, ...end, status: "failed", error: STOPPED }))).toBe("Stopped at: C");
    expect(states(run({ flow, ...ok }))).toEqual(["done", "done", "unreported", "done", "done"]);
    expect(line(run({ flow: stepReport(flow, 1, "failed", "", at(21))!.flow, ...end, status: "failed", error: "No network" }))).toBe("Issue at: A, C");
    expect(line(run({ flow, ...ok }))).toBe("Done, 1 step not reported");
    expect([stepReport(flow, 4, "done", "", at(30)), stepReport(flow, 0, "", "", at(30)), stepReport(flow, NaN, "", "", at(30))]).toEqual([null, null, null]);
    expect(stepReport(flow, 2, "", "", at(30))!.line).toBe("Step 2 started: B");
  });

  it("each step has the tools of its own time, and nothing to tell is no report", () => {
    const tool = (s: number, title: string) => ({ at: at(s), kind: "tool" as const, title, detail: "x" });
    const r = run({ flow: reported([1, "", 1], [2, "skipped", 10, "Nothing waits"], [3, "", 11]), ...ok, output: "[SILENT]", steps: [tool(2, "search"), tool(12, "write")] });
    expect(states(r)).toEqual(["done", "done", "skipped", "done", "skipped"]);
    expect(line(r)).toBe("All steps done");
    expect(jobSteps([r], r, nova).map((s) => s.detail)).toEqual(["Started by: Schedule", "1 tool: search", "Nothing waits", "1 tool: write", "Nothing to tell"]);
    expect(states(run({ flow: reported([1, "done", 40], [2, "done", 40], [3, "done", 40]) }))).toEqual(["done", "done", "done", "done", "running"]);
  });

  it("the CEO lines of a report are not what it said, and the setting of the job is in the flow (sections 23 and 39)", () => {
    const flow = flowStart(ABC, "Nova");
    const told = run({ flow, ...ok, output: "CEO: risk: The hall is not confirmed.\n\nThe hall has not answered." }), none = run({ flow, ...ok, output: "CEO: none\nTwelve newsletters were filed." });
    expect([runSaid(told), runSaid(none), states(none).at(-1)]).toEqual(["The hall has not answered.", "", "skipped"]);
    const points = (tells: "act" | "problems" | "execution") => { const all = flowChart({ ...FACTS, prompt: ABC, phone: true, tells }); return [all.at(-1)!.points, all.at(-3)!.branch!.lines.slice(1)]; };
    expect(points("act")).toEqual([["Only what the CEO must act on or decide appears in CEO Update", "It is sent to the CEO's phone"], ["CEO Update shows it", "The CEO's phone gets a message"]]);
    expect(points("problems")).toEqual([["Only a run that failed appears in CEO Update", "Every run is on the Execution tab", "A failure is sent to the CEO's phone"], ["CEO Update shows it", "The CEO's phone gets a message"]]);
    expect(points("execution")[1]).toEqual(["The CEO's phone gets a message"]);
  });

  it("a run from before has three steps, and a run has a name", () => {
    const old = run(ok);
    expect(jobSteps([old], old, nova).map((s) => [s.title, s.state])).toEqual([["Trigger", "done"], ["Nova does the work", "done"], ["Report to the CEO", "done"]]);
    expect(runLabel("4f2a9c1b-77")).toBe("RUN-4F2A9C");
    expect(runSaid(run({ ...ok, output: "**New lead:** run `make.py`\nnow" }))).toBe("New lead: run make.py now");
    expect([runSaid(run({ ...ok, output: "[SILENT]" })), runSaid(run({ ...end, status: "failed", error: "No key" }))]).toEqual(["", "No key"]);
    expect(stepPrompt(flowStart(ABC, "Nova"))).toContain("these steps:\n1. A\n2. B\n3. C\nCall workflow_step");
    expect(stepPrompt(flowStart(ABC, "Nova"))).toMatch(/Report every step of the list\..*Before your final answer, report every step that has no report yet/);
    // A step done together with another: the running one keeps running.
    expect(stepReport(stepReport(flowStart(ABC, "Nova"), 2, "", "", at(20))!.flow, 1, "done", "", at(21))!.flow.map((s) => s.state)).toEqual(["done", "running", "waiting"]);
  });

  it("the flowchart in order, with the other ways out", () => {
    const X = "1. A. If x, y.\n2. B\n3. C", empty = chart(X);
    expect(empty.map((n) => n.title)).toEqual(["Trigger", "Ready to start?", "A", "X?", "B", "C", "Finished?", "Anything to tell?", "Report to the CEO"]);
    expect(empty.flatMap((n) => (n.branch ? [[n.branch.label, n.branch.alert]] : []))).toEqual([["No", true], ["Yes", false], ["No", true], ["No", false]]);
    expect(empty.every((n) => n.mark === "none" && !n.branch?.taken)).toBe(true);
    const flow = [1, 2].reduce((f, step) => stepReport(f, step, "", "", at(step))!.flow, flowStart(X, "Nova"));
    expect(chart(X, run({ flow })).map((n) => n.mark)).toEqual(["done", "done", "done", "done", "running", "none", "none", "none", "none"]);
    const failed = chart(X, run({ flow, ...end, status: "failed", error: "No key" }));
    expect(failed.map((n) => n.mark)).toEqual(["done", "done", "done", "done", "failed", "none", "failed", "none", "none"]);
    expect([failed[6].branch!.taken, failed[7].branch!.taken]).toEqual([true, false]);
    const silent = chart(X, run({ flow, ...ok, output: "[SILENT]" }));
    expect([silent[7].branch!.taken, silent[8].mark]).toEqual([true, "none"]);
    // Other steps than the last run's carry the marks of section 27.
    expect(chart("1. New\n2. Newer", run({ flow, ...end, status: "failed", error: "No key" })).slice(2, 4).map((n) => n.mark)).toEqual(["failed", "none"]);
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

describe("spec section 47: every workflow shows its status and its last executions", () => {
  const ran = (hour: number, more: Partial<Run> = {}) => run({ ...done, startedAt: `2026-12-28T${String(hour).padStart(2, "0")}:00:00.000Z`, ...more });
  it("test vector: the newest execution is the status, and the marks are the last ones", () => {
    const s = jobStatus([ran(1), ran(3, { status: "failed", error: "No key" }), ran(2), ran(9, { job: "j2" })], "j1");
    expect([s.state, s.error, ...[...s.marks].reverse().map((m) => m.state)]).toEqual(["failed", "No key", "completed", "completed", "failed"]);
    expect(jobStatus([ran(1), ran(2, { status: "failed", error: STOPPED })], "j1")).toMatchObject({ state: "stopped", error: "" });
    const nine = jobStatus([...Array.from({ length: 9 }, (_, i) => ran(i)), ran(20, { parentRunId: "p" })], "j1");
    expect([nine.marks.length, nine.marks[6].at.slice(11, 13), nine.marks[0].at.slice(11, 13)]).toEqual([7, "02", "08"]);
    expect([jobStatus([], "j1").state, jobStatus([], "j1", "2026-12-28T09:00:00.000Z").state, jobStatus([run()], "j1").state]).toEqual(["never", "earlier", "running"]);
  });
  it("test vector: several hours in words", () => {
    expect(["0 9,12,15 * * *", "30 8,17 * * 1-5", "0 9,25 * * *"].map(cronWords)).toEqual(["Every day at 9:00, 12:00 and 15:00", "Monday to Friday at 8:30 and 17:30", "At 0 9,25 * * *"]);
  });
  it("test vector: all together", () => {
    expect(jobSummary(["completed", "failed", "completed", "running", "never"])).toBe("5 workflows: 1 running, 2 completed, 1 failed, 1 not run yet");
    expect([jobSummary(["completed"]), jobSummary([])]).toEqual(["1 workflow: 1 completed", ""]);
  });
});
