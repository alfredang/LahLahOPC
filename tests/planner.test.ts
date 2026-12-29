import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PlannerStore } from "../electron/store";
import { dueReminders, emptyData, isOverdue, itemsFor, monthDays, readData, searchItems, tasksFor } from "../shared/planner";
import type { Item } from "../shared/types";

const now = new Date(2026, 11, 24, 10, 30).getTime();
const hour = 3_600_000;
const item = (id: string, patch: Partial<Item> = {}): Item => ({
  id, title: id, notes: "", kind: "task", date: null, done: false, pinned: false, priority: "none", listId: null, createdAt: 0, doneAt: null, ...patch,
});
const ids = (list: Item[]) => list.map((i) => i.id);

describe("views", () => {
  const items = [
    item("undated"),
    item("late", { date: now - hour }),
    item("lunch", { kind: "appointment", date: now + 2 * hour }),
    item("next", { date: now + 30 * hour }),
    item("urgent", { priority: "critical" }),
    item("pin", { pinned: true }),
    item("gone", { done: true, doneAt: now, date: now }),
  ];
  it("shows the right items", () => {
    // Schedules lists appointments only, Tasks tasks only (spec section 31).
    expect(ids(itemsFor({ type: "today" }, items, now))).toEqual(["lunch"]);
    expect(ids(tasksFor("today", items, now))).toEqual(["late"]);
    // Newest first by the time each was made (spec section 33); made at the same time, they keep their order.
    expect(ids(tasksFor("all", items, now))).toEqual(["undated", "late", "next", "urgent", "pin"]);
    const nine = now - 3 * hour;
    expect(ids(tasksFor("all", [item("a", { createdAt: nine, pinned: true, priority: "critical" }), item("b", { createdAt: nine + hour }), item("c", { createdAt: nine + 2 * hour })], now))).toEqual(["c", "b", "a"]);
    expect(ids(tasksFor("pinned", items, now))).toEqual(["pin"]);
    expect(ids(tasksFor("done", items, now))).toEqual(["gone"]);
    expect(ids(itemsFor({ type: "archive" }, [...items, item("met", { kind: "appointment", date: now - hour, done: true, doneAt: now })], now))).toEqual(["met"]);
    expect(ids(itemsFor({ type: "appointments" }, items, now))).toEqual(["lunch"]);
    expect(ids(itemsFor({ type: "tasks" }, items, now))).toEqual(["pin", "urgent", "late", "next", "undated"]);
  });
  it("knows what is overdue", () => {
    expect(isOverdue(items[1], now)).toBe(true);
    expect(isOverdue(item("earlier today", { kind: "appointment", date: now - hour }), now)).toBe(false);
    expect(isOverdue(item("done", { date: now - hour, done: true }), now)).toBe(false);
  });
  it("searches titles, notes and project names", () => {
    const all = [item("a", { title: "Call Ben", projectId: "p" }), item("b", { notes: "ask ben" }), item("c")];
    const name = (i: Item) => (i.projectId === "p" ? "Clients" : null);
    expect(ids(searchItems(all, name, "BEN"))).toEqual(["a", "b"]);
    expect(ids(searchItems(all, name, "clients ben"))).toEqual(["a"]);
    const mixed = [item("t", { title: "Ben report" }), item("m", { title: "Meet Ben", kind: "appointment", date: now })];
    expect(ids(searchItems(mixed, () => null, "ben", "task"))).toEqual(["t"]);
    expect(ids(searchItems(mixed, () => null, "ben", "appointment"))).toEqual(["m"]);
  });
  it("keeps the project of a task, and leaves it out when there is none", () => {
    const data = { ...emptyData(), items: [item("a", { projectId: "p1" }), item("b")] };
    const back = readData(JSON.stringify(data)).items;
    expect(back[0].projectId).toBe("p1");
    expect("projectId" in back[1]).toBe(false);
  });
});

it("lays out a month from the chosen first day", () => {
  const monday = monthDays(2026, 11, 1);
  expect(new Date(monday[0])).toEqual(new Date(2026, 10, 30));
  expect(new Date(monthDays(2026, 11, 0)[0])).toEqual(new Date(2026, 10, 29));
  expect(monday).toHaveLength(42);
});

it("reminds once, before an appointment and when a to-do is due", () => {
  const data = { ...emptyData(), items: [item("appt", { kind: "appointment", date: now + 15 * 60_000 }), item("todo", { date: now }), item("later", { date: now + hour })] };
  expect(ids(dueReminders(data, now - 20_000, now))).toEqual(["appt", "todo"]);
  expect(dueReminders(data, now, now + 20_000)).toEqual([]);
  data.settings.reminders = false;
  expect(dueReminders(data, now - 20_000, now)).toEqual([]);
});

describe("files", () => {
  it("refuses other files and repairs bad fields", () => {
    expect(() => readData("{}")).toThrow();
    expect(() => readData("nope")).toThrow();
    const d = readData(JSON.stringify({ version: 1, lists: [], items: [{ id: "1", title: "x", kind: "appointment", date: "soon", listId: "missing", priority: 9 }, { id: "1", title: "copy" }, null] }));
    expect(d.items).toEqual([item("1", { title: "x" })]);
  });
  it("saves, keeps the previous save, and survives a damaged file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
    const store = new PlannerStore(dir);
    expect(store.load()).toEqual({ data: emptyData(), warning: null });
    store.save({ ...emptyData(), items: [item("one")] });
    store.save({ ...emptyData(), items: [item("one"), item("two")] });
    expect(ids(store.load().data.items)).toEqual(["one", "two"]);
    fs.writeFileSync(store.file, "{ damaged");
    const back = store.load();
    expect(ids(back.data.items)).toEqual(["one"]);
    expect(back.warning).toContain("previous save");
    expect(fs.readdirSync(dir).some((f) => f.startsWith("planner.unreadable-"))).toBe(true);
    fs.rmSync(dir, { recursive: true });
  });
});
