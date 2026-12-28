// Spec section 23: which runs are entries of CEO Update, how they are titled, filtered and counted.
import { describe, expect, it } from "vitest";
import { EARLIER } from "../shared/workforce/channels";
import { STOPPED, type Origin, type Run } from "../shared/workforce/types";
import { byDay, dayOf, filterUpdates, saysNothing, unopenedToday, updateEntries } from "../shared/workforce/update";

let n = 0;
const run = (patch: Partial<Run> = {}): Run => ({
  id: `r${++n}`, parentRunId: null, memberId: "nova", origin: "task", input: "Count the otters", output: "Twelve otters.", status: "succeeded", error: "", steps: [],
  startedAt: "2026-12-28T01:00:00.000Z", endedAt: "2026-12-28T01:01:00.000Z", ...patch,
});

describe("spec section 23: CEO Update", () => {
  it("an entry is the end of a top-level run: an answer, a schedule's report, or the problem that stopped it", () => {
    const task = run(), report = run({ origin: "schedule", job: "job-id", jobName: "Morning brief", input: "List today's appointments.", output: "Two meetings.\n\nOne at nine.\nOne at two.\nNothing else." });
    const failed = run({ status: "failed", output: "", error: "OpenAI 500: upstream is down" });
    const child = run({ parentRunId: task.id, origin: "delegate" }), going = run({ status: "running", output: "", endedAt: null });
    const entries = updateEntries([going, child, failed, report, task]);
    expect(entries.map((e) => [e.id, e.kind, e.problem])).toEqual([[failed.id, "task", true], [report.id, "report", false], [task.id, "task", false]]);
    expect(entries[1]).toMatchObject({ title: "Morning brief", at: "2026-12-28T01:01:00.000Z", preview: "Two meetings.\nOne at nine." });
    expect(entries[0].preview).toBe("OpenAI 500: upstream is down");
    expect(entries[2].title).toBe("Count the otters");
  });

  it("leaves out chats, look backs, reports that say nothing and a task the CEO stopped", () => {
    const kept = (patch: Partial<Run>) => updateEntries([run(patch)]).length === 1;
    for (const origin of ["chat", "review"] as Origin[]) expect(kept({ origin }), origin).toBe(false);
    for (const origin of ["task", "schedule", "webhook", "card", "telegram", "discord", "slack"] as Origin[]) expect(kept({ origin }), origin).toBe(true);
    for (const output of ["", "  \n ", "[SILENT]", " [silent] nothing new today"]) expect(kept({ origin: "schedule", output }), JSON.stringify(output)).toBe(false);
    expect(saysNothing("Nothing is [SILENT] here")).toBe(false);
    expect(kept({ status: "failed", output: "", error: STOPPED })).toBe(false);
    // A failed report is a problem, even with nothing said.
    expect(updateEntries([run({ origin: "schedule", job: "j1", jobName: "Brief", status: "failed", output: "", error: "No key" })])[0]).toMatchObject({ kind: "report", problem: true, title: "Brief", preview: "No key" });
    // A run whose parent is no longer kept counts as a task of its own.
    expect(kept({ parentRunId: "gone", origin: "delegate" })).toBe(true);
  });

  it("titles a task with its first 80 characters, without what a chat added", () => {
    const long = `Write   the launch plan\nfor ${"the otter exhibit ".repeat(8)}`;
    const [e] = updateEntries([run({ input: `${long}${EARLIER}You: hello` })]);
    expect(e.title).toHaveLength(80);
    expect(e.title.startsWith("Write the launch plan for the otter exhibit the otter")).toBe(true);
    expect(updateEntries([run({ job: "j2", jobName: "Run now", origin: "task" })])[0]).toMatchObject({ kind: "report", title: "Run now" });
  });

  it("is newest first by when the run ended, filtered by kind and searched by every word", () => {
    const a = run({ endedAt: "2026-12-27T03:00:00.000Z", output: "Otters sleep holding hands." });
    const b = run({ origin: "schedule", job: "job-id", jobName: "Evening report", endedAt: "2026-12-28T09:00:00.000Z", output: "Sales were flat." });
    const c = run({ status: "failed", error: "The model refused.", output: "", endedAt: "2026-12-28T05:00:00.000Z", memberId: "atlas" });
    const all = updateEntries([a, b, c]);
    const name = (id: string) => (id === "atlas" ? "Atlas" : "Nova");
    expect(all.map((e) => e.id)).toEqual([b.id, c.id, a.id]);
    expect(filterUpdates(all, "reports", "", name).map((e) => e.id)).toEqual([b.id]);
    expect(filterUpdates(all, "tasks", "", name).map((e) => e.id)).toEqual([c.id, a.id]);
    expect(filterUpdates(all, "problems", "", name).map((e) => e.id)).toEqual([c.id]);
    expect(filterUpdates(all, "all", "  HANDS otters ", name).map((e) => e.id)).toEqual([a.id]);
    expect(filterUpdates(all, "all", "atlas refused", name).map((e) => e.id)).toEqual([c.id]);
    expect(filterUpdates(all, "reports", "otters", name)).toEqual([]);
  });

  it("groups by local day and counts today's entries that were not opened", () => {
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    const today = [run({ endedAt: local(28, 9) }), run({ endedAt: local(28, 23) })], before = run({ endedAt: local(27, 23) });
    const all = updateEntries([...today, before]);
    expect(byDay(all).map(([day, list]) => [day, list.length])).toEqual([["2026-12-28", 2], ["2026-12-27", 1]]);
    const now = new Date(2026, 11, 28, 12);
    expect(dayOf(now)).toBe("2026-12-28");
    expect(unopenedToday(all, new Set(), now)).toBe(2);
    expect(unopenedToday(all, new Set([today[0].id, before.id]), now)).toBe(1);
    expect(unopenedToday(all, new Set(), new Date(2026, 11, 29, 8))).toBe(0);
  });
});
