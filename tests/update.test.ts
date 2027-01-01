// Spec section 23: which runs are entries of CEO Update, how they are titled, filtered and counted.
import { describe, expect, it } from "vitest";
import { EARLIER } from "../shared/workforce/channels";
import { STOPPED, type Origin, type Run } from "../shared/workforce/types";
import { headline, phonesReport, readReport, reportRules, showsUpdate, tellingOf, topicsByName } from "../shared/workforce/telling";
import { byDay, dayOf, filterUpdates, saysNothing, toldBefore, unopenedToday, updateEntries } from "../shared/workforce/update";
import { rightWeekdays, weekdayRule } from "../shared/workforce/weekday";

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
    expect(entries[1]).toMatchObject({ title: "Two meetings.", source: "Morning brief", topics: ["schedule"], at: "2026-12-28T01:01:00.000Z", preview: "" });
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
    expect(updateEntries([run({ job: "j2", jobName: "Run now", origin: "task" })])[0]).toMatchObject({ kind: "report", source: "Run now" });
  });

  it("is newest first by when the run ended, filtered by kind and searched by every word", () => {
    const a = run({ endedAt: "2026-12-27T03:00:00.000Z", output: "Otters sleep holding hands." });
    const b = run({ origin: "schedule", job: "job-id", jobName: "Evening report", endedAt: "2026-12-28T09:00:00.000Z", output: "Sales were flat." });
    const c = run({ status: "failed", error: "The model refused.", output: "", endedAt: "2026-12-28T05:00:00.000Z", memberId: "atlas" });
    const all = updateEntries([a, b, c]);
    const name = (id: string) => (id === "atlas" ? "Atlas" : "Nova");
    expect(all.map((e) => e.id)).toEqual([b.id, c.id, a.id]);
    expect(filterUpdates(all, "schedule", "", name)).toEqual([]);
    expect(filterUpdates(all, "tasks", "", name).map((e) => e.id)).toEqual([c.id, a.id]);
    expect(filterUpdates(all, "risk", "", name).map((e) => e.id)).toEqual([c.id]);
    expect(filterUpdates(all, "all", "  HANDS otters ", name).map((e) => e.id)).toEqual([a.id]);
    expect(filterUpdates(all, "all", "atlas refused", name).map((e) => e.id)).toEqual([c.id]);
    expect(filterUpdates(all, "opportunity", "otters", name)).toEqual([]);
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

describe("spec sections 23 and 39: what a job tells the CEO", () => {
  const job = (output: string, patch: Partial<Run> = {}) => run({ origin: "schedule", job: "j1", jobName: "Alerts", output, ...patch });
  const TWO = "CEO: risk: The hall is not confirmed; call [the venue](https://example.com) today.\n- **CEO: opportunity** \u2014 Quote GASCA_RFQ_1 is due on Friday.\n\n**Report**\n1. The hall.";
  const OLD = "Checks done.\n\n**New since the 12:00 run**\n\n1. **The [hall](https://example.com/a) is not confirmed.** ([Gmail](https://example.com/#all/1))\n   - Asked twice.\n2. **An invoice is late.**\n\n**Still open:**\n- One more.";

  it("reads the lines and takes them off the report", () => {
    expect(readReport(TWO)).toEqual({ points: [{ topics: ["risk"], text: "The hall is not confirmed; call the venue today." }, { topics: ["opportunity"], text: "Quote GASCA_RFQ_1 is due on Friday." }], text: "**Report**\n1. The hall." });
    expect(readReport("**CEO: Schedule, risk**\n\nTwo classes clash.")).toEqual({ points: [{ topics: ["risk", "schedule"], text: "" }], text: "Two classes clash." });
    expect(readReport("CEO: none\r\nAll went well.")).toEqual({ points: [], text: "All went well." });
    expect(readReport("CEO: none.\nCEO: risk: Late.\nMore.").points).toEqual([{ topics: ["risk"], text: "Late." }]);
    expect(readReport("CEO: risk of rain\nTake care.")).toEqual({ points: null, text: "CEO: risk of rain\nTake care." });
    expect(readReport("CEO: schedule: Two classes clash.").text).toBe("Two classes clash.");
  });

  it("makes an entry of each line, and none of CEO: none", () => {
    const r = job(TWO), entries = updateEntries([r]);
    expect(entries.map((e) => [e.id, e.title, e.topics.join(), e.source, e.preview])).toEqual([[r.id, "The hall is not confirmed; call the venue today.", "risk", "Alerts", ""], [`${r.id}#2`, "Quote GASCA_RFQ_1 is due on Friday.", "opportunity", "Alerts", ""]]);
    expect(entries.every((e) => e.text.startsWith("**Report**"))).toBe(true);
    expect(updateEntries([job("CEO: none\nAll went well."), job("CEO: risk\n[SILENT]")])).toEqual([]);
    expect(updateEntries([run({ output: "CEO: none\nHi" })])[0].text).toBe("CEO: none\nHi");
  });

  it("tells the same sentence once in two days, and the next run what was told", () => {
    const first = job(TWO, { endedAt: "2026-12-28T01:00:00.000Z" }), again = job(TWO, { endedAt: "2026-12-28T03:00:00.000Z" }), later = job(TWO, { endedAt: "2026-12-30T03:00:00.000Z" });
    const moved = job("CEO: opportunity: Quote GASCA_RFQ_1 is due on Monday.\nx", { endedAt: "2026-12-28T03:30:00.000Z" });
    expect(updateEntries([again, first, later, moved]).map((e) => e.id)).toEqual([later.id, `${later.id}#2`, moved.id, first.id, `${first.id}#2`]);
    const told = toldBefore([first], () => undefined, Date.parse("2026-12-28T05:00:00.000Z"));
    expect(told).toEqual(["The hall is not confirmed; call the venue today.", "Quote GASCA_RFQ_1 is due on Friday."]);
    expect(toldBefore([first], () => undefined, Date.parse("2026-12-31T05:00:00.000Z"))).toEqual([]);
    expect(reportRules({}, told)).toContain("\n- Quote GASCA_RFQ_1 is due on Friday.");
    // Another job has it too, and does not tell it again; a job that is Execution only told the CEO nothing.
    const other = job(TWO, { job: "j2", jobName: "Morning Brief", memberId: "m9", endedAt: "2026-12-28T02:00:00.000Z" });
    expect(updateEntries([other, first]).map((e) => e.id)).toEqual([first.id, `${first.id}#2`]);
    expect(toldBefore([first], (id) => (id === "j1" ? { telling: "execution" } : undefined), Date.parse("2026-12-28T05:00:00.000Z"))).toEqual([]);
  });

  it("puts a weekday right that does not fit its date", () => {
    const at = "2026-12-30T06:00:00.000Z";
    for (const [said, right] of [
      ["by Mon 5 Jan; send it", "by Tue 5 Jan; send it"], ["ends Thu 22 Jan 2027.", "ends Fri 22 Jan 2027."], ["Monday, 5 January", "Tuesday, 5 January"], ["Mon, Jan 5", "Tue, Jan 5"], ["5 Jan (Mon)", "5 Jan (Tue)"],
      ['"Yes", \u201Cno\u201D: Mon 5 Jan and Thu 22 Jan', '"Yes", \u201Cno\u201D: Tue 5 Jan and Fri 22 Jan'],
    ]) expect(rightWeekdays(said, at)).toBe(right);
    for (const same of ["Mon 4 Jan", "Wed 22 Apr", "Mon 31 Feb", "Mon 5 Jan 2014", 'They wrote "Mon 5 Jan".', "Tue 29 Dec, Wed 30 Dec 2026, Fri 1 Jan", "Sun 2\u20133 Jan, Mon Jan 2027"]) expect(rightWeekdays(same, at)).toBe(same);
    expect(updateEntries([job("CEO: risk: Send the list by Mon 5 Jan.\nDue Mon 5 Jan.", { startedAt: at, endedAt: at })]).map((e) => [e.title, e.text])).toEqual([["Send the list by Tue 5 Jan.", "Due Tue 5 Jan."]]);
    expect(weekdayRule(new Date(2026, 11, 30))).toMatch(/^Today is Wednesday 30 Dec 2026\. The next Mondays are 4 Jan, 11 Jan, 18 Jan, 25 Jan, 1 Feb, 8 Feb, 15 Feb, 22 Feb, 1 Mar, 8 Mar\. /);
    expect(weekdayRule(new Date(2027, 0, 4))).toContain("The next Mondays are 11 Jan,");
  });

  it("titles an older report with its first finding", () => {
    expect(headline(OLD)).toEqual({ text: "The hall is not confirmed.", more: 1 });
    expect(headline("## Today\n\u{1F9ED} Sales, Tue 29 Dec\n**Summary**\nSales were flat.\nMore.")).toEqual({ text: "Sales were flat.", more: 0 });
    expect(headline("**Nothing**")).toBeNull();
    expect(updateEntries([job(OLD)])[0]).toMatchObject({ title: "The hall is not confirmed.", source: "Alerts", more: 1, topics: [] });
    expect(updateEntries([job("**Nothing**")])[0]).toMatchObject({ title: "Alerts", source: "" });
    expect(updateEntries([run({ output: OLD })])[0]).toMatchObject({ title: "Count the otters", source: "" });
    expect([topicsByName("Daily opportunity brief"), topicsByName("Morning Brief"), topicsByName("Email and calendar alerts")]).toEqual([["opportunity"], ["schedule"], []]);
  });

  it("follows the setting of the job", () => {
    expect([tellingOf(undefined), tellingOf({ tells: "odd" }), tellingOf({ tells: "act" })]).toEqual(["everything", "everything", "act"]);
    expect([showsUpdate("execution", true), showsUpdate("problems", true), showsUpdate("problems", false), showsUpdate("phone", false), showsUpdate("act", false)]).toEqual([false, true, false, false, true]);
    expect([phonesReport("phone"), phonesReport("problems"), phonesReport("execution")]).toEqual([true, false, false]);
    const good = job("Done."), bad = job("", { status: "failed", error: "No key" });
    const ids = (telling: "problems" | "execution" | "act") => updateEntries([good, bad], () => ({ name: "Alerts", telling })).map((e) => e.id);
    expect([ids("problems"), ids("execution"), ids("act")]).toEqual([[bad.id], [], [good.id, bad.id]]);
    expect(reportRules({}, [])).toContain("every quotation to send, re-send or follow up, also for a sale already agreed), risk (");
    expect(reportRules({}, [])).toContain("already agreed, such as an invoice. It gets no line.");
    expect(reportRules({ tells: "execution" }, ["x"])).toBe("");
    expect(reportRules({ tells: "phone" }, ["x"])).not.toContain("CEO: none");
    expect(reportRules({ tells: "act" }, [])).toMatch(/^## Your report\n\nThe CEO wants.*\n\nBegin the report/s);
  });
});
