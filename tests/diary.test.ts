// Spec section 72: CEO Appointments with Today and Upcoming, and CEO Calendar. One rule says what a day holds.
import { describe, expect, it } from "vitest";
import { DIARY, diaryDays, diaryHeading, diaryOn, diaryTab, diaryToday, diaryUpcoming, inDiary, toFollowToday, type DiaryItem } from "../shared/planner";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const now = at(2027, 1, 1, 10);
const one = (id: string, kind: "appointment" | "task", title: string, date: number | null, more: Partial<DiaryItem> = {}): DiaryItem => ({ id, kind, title, date, done: false, archived: false, ...more });
const gone = { done: true, archived: true };
const items: DiaryItem[] = [
  one("a1", "appointment", "Board call", at(2027, 1, 1, 9)),
  one("a2", "appointment", "Lunch with Sam", at(2027, 1, 1, 13), { listId: "L1" }),
  one("a3", "appointment", "Dentist", at(2027, 1, 1, 8), gone),
  one("a9", "appointment", "Late call", at(2027, 1, 1, 23, 59)),
  one("t1", "task", "Sign the lease", at(2027, 1, 1)),
  one("t2", "task", "Send the quote", at(2027, 1, 1, 11)),
  one("t3", "task", "Draft the report", at(2027, 1, 1, 9), { assignee: "Mia" }),
  one("t4", "task", "File the return", at(2027, 1, 1), gone),
  one("a10", "appointment", "Midnight flight", at(2027, 1, 2)),
  one("a4", "appointment", "Class: AI day 1", at(2027, 1, 2, 9), { assignee: "Mia" }),
  one("a7", "appointment", "Removed duplicate", at(2027, 1, 2, 10), { archived: true }),
  one("a5", "appointment", "Audit visit", at(2027, 1, 4, 14)),
  one("t5", "task", "Pay the invoice", at(2027, 1, 4), { listId: "L2" }),
  one("a6", "appointment", "Year-end review", at(2026, 12, 31, 15)),
  one("t6", "task", "Renew the licence", at(2026, 12, 30)),
  one("a8", "appointment", "No date yet", null),
  one("t7", "task", "Some day", null),
];
const rules = { owner: "Alex", showCompleted: true };
const ids = (list: DiaryItem[]) => list.map((i) => i.id).join();
const days = (list: [number, DiaryItem[]][]) => list.map(([day, on]) => `${new Date(day).getDate()}: ${ids(on)}`).join(" | ");

describe("spec section 72: what a day holds", () => {
  it("lists the days that hold something, and what Today and Upcoming list", () => {
    expect(diaryDays(items, rules).map(([d]) => new Date(d).getDate())).toEqual([30, 31, 1, 2, 4]);
    expect(ids(diaryToday(items, now, rules))).toBe("a3,a1,a2,a9,t1,t2");
    expect(diaryTab(DIARY.today, diaryToday(items, now, rules).length)).toBe("Today 6");
    const upcoming = diaryUpcoming(items, now, rules);
    expect(days(upcoming)).toBe("2: a10,a4 | 4: a5,t5");
    expect(diaryTab(DIARY.upcoming, upcoming.flatMap(([, on]) => on).length)).toBe("Upcoming 4");
  });
  it("gives CEO Calendar the same answer for each day", () => {
    expect(ids(diaryOn(items, at(2027, 1, 1), rules))).toBe(ids(diaryToday(items, now, rules)));
    expect(ids(diaryOn(items, at(2027, 1, 2, 15), rules))).toBe("a10,a4");
    expect(ids(diaryOn(items, at(2027, 1, 4), rules))).toBe("a5,t5");
    expect(ids(diaryOn(items, at(2026, 12, 31), rules))).toBe("a6");
    expect(ids(diaryOn(items, at(2026, 12, 30), rules))).toBe("t6");
    expect(["t3", "t4", "a7", "a8", "t7"].map((id) => inDiary(items.find((i) => i.id === id)!, rules))).toEqual([false, false, false, false, false]);
  });
  it("follows Show completed and the list of the calendar", () => {
    const open = diaryToday(items, now, { ...rules, showCompleted: false });
    expect(ids(open)).toBe("a1,a2,a9,t1,t2");
    expect(diaryTab(DIARY.today, open.length)).toBe("Today 5");
    const narrowed = { ...rules, lists: ["L1"] };
    expect(ids(diaryToday(items, now, narrowed))).toBe("a2");
    expect(diaryTab(DIARY.today, 1)).toBe("Today 1");
    expect(diaryUpcoming(items, now, narrowed)).toEqual([]);
    expect(diaryTab(DIARY.upcoming, 0)).toBe("Upcoming");
    // A list inside the chosen one counts.
    expect(days(diaryUpcoming(items, now, { ...rules, lists: ["L1", "L2"] }))).toBe("4: t5");
  });
  it("changes the day at midnight", () => {
    expect(new Date(diaryUpcoming(items, at(2027, 1, 1, 23, 59), rules)[0][0]).getDate()).toBe(2);
    expect(diaryToday(items, at(2027, 1, 3, 9), rules)).toEqual([]);
    expect(DIARY.emptyToday).toBe("Nothing to follow today.");
    expect(DIARY.emptyUpcoming).toBe("Nothing after today yet.");
  });
  it("orders the same time by title, then by id", () => {
    const same = [one("b", "appointment", "Same", at(2027, 1, 5, 9)), one("a", "appointment", "Same", at(2027, 1, 5, 9)), one("c", "appointment", "Alpha", at(2027, 1, 5, 9))];
    expect(ids(diaryOn(same, at(2027, 1, 5), rules))).toBe("c,a,b");
  });
  it("takes a ticked task off the page and the calendar, and counts what is still to follow", () => {
    expect(toFollowToday(items, now, rules)).toBe(5);
    const ticked = items.map((i) => (i.id === "t1" ? { ...i, ...gone } : i));
    expect(ids(diaryToday(ticked, now, rules))).toBe("a3,a1,a2,a9,t2");
    expect(diaryTab(DIARY.today, diaryToday(ticked, now, rules).length)).toBe("Today 5");
    expect(ids(diaryOn(ticked, at(2027, 1, 1), rules))).not.toContain("t1");
  });
  it("knows the owner's own task whatever the case and the outer spaces", () => {
    expect(inDiary(one("x", "task", "Mine", at(2027, 1, 1), { assignee: "  alex " }), rules)).toBe(true);
    expect(inDiary(one("x", "task", "Mine", at(2027, 1, 1), { assignee: "" }), rules)).toBe(true);
    expect(inDiary(one("x", "appointment", "Hers", at(2027, 1, 1), { assignee: "Mia" }), rules)).toBe(true);
  });
  it("reads an item of this app, which is archived when it is ticked", () => {
    const here = (kind: "appointment" | "task", done: boolean): DiaryItem => ({ id: "h", kind, title: "Here", date: at(2027, 1, 1, 9), done });
    expect([inDiary(here("appointment", false)), inDiary(here("appointment", true)), inDiary(here("appointment", true), { showCompleted: false }), inDiary(here("task", false)), inDiary(here("task", true))]).toEqual([true, true, false, true, false]);
  });
  it("writes the heading of a day", () => {
    expect(diaryHeading(at(2027, 1, 1), now)).toBe("Today · Friday, 1 January");
    expect(diaryHeading(at(2027, 1, 2), now)).toBe("Tomorrow · Saturday, 2 January");
    expect(diaryHeading(at(2027, 1, 4), now)).toBe("Monday, 4 January");
    expect(diaryHeading(at(2028, 1, 3), now)).toBe("Monday, 3 January 2028");
    expect(diaryHeading(at(2027, 1, 29), now, "Chinese New Year")).toBe("Friday, 29 January · Chinese New Year");
    expect([DIARY.appointments, DIARY.calendar, DIARY.task, DIARY.listView, DIARY.emptyDay, DIARY.deleteTask, DIARY.onlyList("Clients")]).toEqual(["CEO Appointments", "CEO Calendar", "Task", "Appointments and tasks", "Nothing on this day.", "Delete this task?", "Only the list “Clients”, as CEO Calendar is set."]);
  });
});
