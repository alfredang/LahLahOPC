import { describe, expect, it } from "vitest";
import { isDue, nextRun, parseCron, scheduleProblem, scheduleSummary } from "../shared/workforce/schedule";
import { newMember, newSchedule } from "../shared/workforce/team";
import type { Schedule } from "../shared/workforce/types";

const SG = "Asia/Singapore";
const at = (text: string) => new Date(text);
const sched = (patch: Partial<Schedule>): Schedule => ({ ...newSchedule(), prompt: "Do it", ...patch });
const next = (s: Schedule, after: string) => nextRun(s, at(after), SG)?.toISOString();
const utc = (text: string) => at(text).toISOString();

describe("spec section 10: schedules in Asia/Singapore", () => {
  it("daily 07:00", () => {
    const s = sched({ kind: "daily", time: "07:00" });
    expect(next(s, "2026-12-24T06:59:00+08:00")).toBe(utc("2026-12-24T07:00:00+08:00"));
    expect(next(s, "2026-12-24T07:00:00+08:00")).toBe(utc("2026-12-25T07:00:00+08:00"));
  });
  it("weekly 09:30 on Monday and Wednesday", () => {
    const s = sched({ kind: "weekly", time: "09:30", weekdays: [1, 3] });
    expect(next(s, "2026-12-24T10:00:00+08:00")).toBe(utc("2026-12-28T09:30:00+08:00"));
    expect(at("2026-12-28T09:30:00+08:00").getUTCDay()).toBe(1); // the answer is a Monday
  });
  it("cron */15 9-17 * * 1-5 skips the weekend", () => {
    expect(next(sched({ kind: "cron", cron: "*/15 9-17 * * 1-5" }), "2026-12-25T17:45:00+08:00")).toBe(utc("2026-12-28T09:00:00+08:00"));
  });
  it("cron 0 0 1 * 0 matches day-of-month OR day-of-week", () => {
    expect(next(sched({ kind: "cron", cron: "0 0 1 * 0" }), "2026-12-24T00:00:00+08:00")).toBe(utc("2026-12-27T00:00:00+08:00"));
    // and the 1st still matches when it is not a Sunday (Friday 1 January 2027)
    expect(next(sched({ kind: "cron", cron: "0 0 1 * 0" }), "2026-12-27T00:00:00+08:00")).toBe(utc("2027-01-01T00:00:00+08:00"));
  });
  it("rejects cron 61 * * * * and * * *", () => {
    expect(parseCron("61 * * * *")).toBeNull();
    expect(parseCron("* * *")).toBeNull();
    expect(scheduleProblem(sched({ kind: "cron", cron: "61 * * * *" }))).toMatch(/cron/);
    expect(scheduleProblem(sched({ kind: "cron", cron: "* * *" }))).toMatch(/cron/);
    expect(nextRun(sched({ kind: "cron", cron: "* * *" }), at("2026-12-24T00:00:00Z"), SG)).toBeNull();
  });
  it("interval 60 counts from the last run", () => {
    const s = sched({ kind: "interval", everyMinutes: 60, lastRunAt: "2026-12-24T01:00:00Z" });
    expect(next(s, "2026-12-24T01:10:00Z")).toBe("2026-12-24T02:00:00.000Z");
  });
});

describe("cron parsing", () => {
  it("reads lists, ranges and steps, and treats 0 and 7 as Sunday", () => {
    const c = parseCron("0,30 8-10 1-10/3 */6 0,7")!;
    expect([...c.minutes]).toEqual([0, 30]);
    expect([...c.hours]).toEqual([8, 9, 10]);
    expect([...c.days]).toEqual([1, 4, 7, 10]);
    expect([...c.months]).toEqual([1, 7]);
    expect([...c.weekdays]).toEqual([7]);
  });
  it("refuses names, ?, L, # and out-of-range values", () => {
    for (const bad of ["* * * JAN *", "* * ? * *", "* * L * *", "* * * * 1#2", "* 24 * * *", "* * 0 * *", "* * * 13 *", "* * * * 8", "5-1 * * * *", "*/0 * * * *", "", "* * * * * *"]) {
      expect(parseCron(bad), bad).toBeNull();
    }
  });
  it("finds 29 February across years", () => {
    expect(next(sched({ kind: "cron", cron: "0 12 29 2 *" }), "2026-12-24T00:00:00+08:00")).toBe(utc("2028-02-29T12:00:00+08:00"));
  });
});

describe("other rules", () => {
  it("an interval never answers earlier than `after`, and starts from `after` when it has never run", () => {
    expect(next(sched({ kind: "interval", everyMinutes: 60, lastRunAt: "2026-12-20T00:00:00Z" }), "2026-12-24T01:10:00Z")).toBe("2026-12-24T01:10:00.000Z");
    expect(next(sched({ kind: "interval", everyMinutes: 30 }), "2026-12-24T01:10:00Z")).toBe("2026-12-24T01:40:00.000Z");
  });
  it("skips a wall-clock time that daylight saving removes", () => {
    // 02:30 does not exist in New York on 8 March 2026; the next 02:30 is the day after.
    const s = sched({ kind: "daily", time: "02:30" });
    expect(nextRun(s, at("2026-03-08T00:00:00-05:00"), "America/New_York")?.toISOString()).toBe(at("2026-03-09T02:30:00-04:00").toISOString());
  });
  it("is due once after missed runs, only for an enabled agent with an enabled schedule", () => {
    const agent = newMember("agent", { name: "A" });
    const s = sched({ kind: "daily", time: "07:00" });
    const firstSeen = at("2026-12-20T00:00:00+08:00"); // four mornings were missed while the app was closed
    const now = at("2026-12-24T08:00:00+08:00");
    expect(isDue(s, agent, firstSeen, now, SG)).toBe(true);
    const fired = { ...s, lastRunAt: now.toISOString() }; // firing sets lastRunAt = now
    expect(isDue(fired, agent, firstSeen, now, SG)).toBe(false);
    expect(isDue(fired, agent, firstSeen, at("2026-12-25T06:59:00+08:00"), SG)).toBe(false);
    expect(isDue(fired, agent, firstSeen, at("2026-12-25T07:00:00+08:00"), SG)).toBe(true);
    expect(isDue({ ...s, enabled: false }, agent, firstSeen, now, SG)).toBe(false);
    expect(isDue(s, { ...agent, enabled: false }, firstSeen, now, SG)).toBe(false);
    expect(isDue(s, { ...agent, kind: "human" }, firstSeen, now, SG)).toBe(false);
    expect(isDue(s, agent, now, now, SG)).toBe(false); // first seen just now: nothing was missed
    // Switched back on (or given a new time) after a run days ago: it counts from now, not from that run.
    expect(isDue({ ...s, lastRunAt: "2026-12-20T00:00:00Z" }, agent, at("2026-12-24T07:30:00+08:00"), now, SG)).toBe(false);
    const hourly = sched({ kind: "interval", everyMinutes: 60, lastRunAt: "2026-12-20T00:00:00Z" });
    expect(isDue(hourly, agent, at("2026-12-24T07:30:00+08:00"), now, SG)).toBe(false);
    expect(isDue(hourly, agent, at("2026-12-24T07:00:00+08:00"), now, SG)).toBe(true);
  });
  it("checks a schedule before it is saved", () => {
    expect(scheduleProblem(sched({ kind: "interval", everyMinutes: 4 }))).toBeTruthy();
    expect(scheduleProblem(sched({ kind: "interval", everyMinutes: 10081 }))).toBeTruthy();
    expect(scheduleProblem(sched({ kind: "interval", everyMinutes: 5 }))).toBeNull();
    expect(scheduleProblem(sched({ kind: "daily", time: "7:00" }))).toBeTruthy();
    expect(scheduleProblem(sched({ kind: "weekly", weekdays: [] }))).toBeTruthy();
    expect(scheduleProblem(sched({ prompt: " " }))).toBeTruthy();
  });
});

describe("one-line summary", () => {
  it("says when a job runs", () => {
    expect([sched({ kind: "interval", everyMinutes: 60 }), sched({ kind: "daily", time: "07:00" }), sched({ kind: "weekly", weekdays: [3, 1], time: "09:30" }), sched({ kind: "cron", cron: "0 9 * * 1-5" })].map(scheduleSummary))
      .toEqual(["Every 60 min", "Daily at 07:00", "Mon, Wed at 09:30", "Cron 0 9 * * 1-5"]);
  });
});
