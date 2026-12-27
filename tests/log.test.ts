import { describe, expect, it } from "vitest";
import { executionLog, logDay, logText, logTime } from "../shared/workforce/log";
import { iso, type Run, type RunStep } from "../shared/workforce/types";

const T = new Date(2026, 11, 28, 9, 5, 0).getTime(); // local time, as the log shows it
const at = (s: number) => iso(T + s * 1000);
const step = (s: number, kind: RunStep["kind"], title: string, detail = ""): RunStep => ({ at: at(s), kind, title, detail });
const run = (id: string, memberId: string, start: number, end: number | null, more: Partial<Run> = {}): Run => ({
  id, parentRunId: null, memberId, origin: "chat", input: `do ${id}`, output: end === null ? "" : `${id} done`, status: end === null ? "running" : "succeeded",
  error: "", steps: [], startedAt: at(start), endedAt: end === null ? null : at(end), ...more,
});
const brief = (runs: Run[], f = {}) => executionLog(runs, f).map((l) => `${l.memberId} ${l.event}${l.title ? ` ${l.title}` : ""}`);

// As stored: newest first.
const hub = run("hub", "atlas", 0, 72, { steps: [step(0, "note", "Connector down"), step(60, "handoff", "Delegated to Nova", "find\n→ found")] });
const child = run("child", "nova", 2, 60, { parentRunId: "hub", steps: [step(30, "tool", "Search")] });
const broken = run("broken", "echo", 100, 101, { status: "failed", output: "", error: "No key" });
const live = run("live", "atlas", 200, null, { steps: [step(205, "tool", "Look")] });
const runs = [live, broken, child, hub];

describe("the execution log", () => {
  it("has a line for every start, step and end, sub-agents' too, newest first", () => {
    expect(brief(runs)).toEqual([
      "atlas Tool Look", "atlas Started",
      "echo Failed", "echo Started",
      "atlas Finished 1 min 12 s", "atlas Hand-off Delegated to Nova", "nova Finished 58 s", "nova Tool Search", "nova Started", "atlas Note Connector down", "atlas Started",
    ]);
    const log = executionLog(runs);
    expect(log.find((l) => l.event === "Failed")!.detail).toBe("No key");
    expect(log.find((l) => l.event === "Finished")!.detail).toBe("hub done");
    expect(log.at(-1)!.detail).toBe("do hub");
    expect(new Set(log.map((l) => l.id)).size).toBe(log.length);
  });

  it("keeps what happened in one second in order", () => {
    const a = run("a", "atlas", 0, 0, { steps: [step(0, "handoff", "1"), step(0, "handoff", "2"), step(0, "note", 'Webhook "x" sent')] });
    const kids = [run("k2", "echo", 0, 0, { parentRunId: "a" }), run("k1", "nova", 0, 0, { parentRunId: "a" })];
    expect(brief([...kids, a]).reverse()).toEqual(["atlas Started", "nova Started", "nova Finished 0 s", "atlas Hand-off 1", "echo Started", "echo Finished 0 s", "atlas Hand-off 2", "atlas Finished 0 s", 'atlas Note Webhook "x" sent']);
  });

  it("ends a run that the app closed on after its last event", () => {
    const cut = run("cut", "atlas", 0, 0, { status: "failed", error: "The app was closed before this run finished.", steps: [step(40, "tool", "Look")] });
    expect(brief([cut])).toEqual(["atlas Failed", "atlas Tool Look", "atlas Started"]);
  });

  it("filters by task, by agent, and by works that run or failed", () => {
    expect(new Set(executionLog(runs, { work: "hub" }).map((l) => l.workId))).toEqual(new Set(["hub"]));
    expect(brief(runs, { work: "hub", member: "nova" })).toEqual(["nova Finished 58 s", "nova Tool Search", "nova Started"]);
    expect(brief(runs, { show: "running" })).toEqual(["atlas Tool Look", "atlas Started"]);
    expect(brief(runs, { show: "failed" })).toEqual(["echo Failed", "echo Started"]);
    // A work counts as failed when a run inside it failed, and then all its events show.
    expect(brief([{ ...child, status: "failed", error: "x" }, hub], { show: "failed" })).toHaveLength(7);
    expect(executionLog(runs, { work: "hub", show: "failed" })).toEqual([]);
    expect(executionLog([])).toEqual([]);
  });

  it("treats a run whose parent is no longer stored as a work of its own", () => {
    expect(executionLog([child]).every((l) => l.workId === "child")).toBe(true);
  });

  it("writes times, days and plain text", () => {
    const now = new Date(2026, 11, 28, 23, 0, 0);
    expect(logTime(at(7))).toBe("09:05:07");
    expect([at(0), at(-86400), at(-2 * 86400)].map((x) => logDay(x, now))).toEqual(["Today", "Yesterday", "26 Dec 2026"]);
    expect(logDay(iso(new Date(2026, 8, 3, 12)), now)).toBe("3 Sep 2026");
    expect(logText(executionLog([child, hub], { member: "atlas" }).slice(0, 2), () => "Atlas")).toBe("2026-12-28 09:06:12  Atlas  Finished  1 min 12 s · hub done\n2026-12-28 09:06:00  Atlas  Hand-off  Delegated to Nova · find → found");
  });
});
