// The planner's rules: what each view shows, how items sort, and reading a saved file safely.
import type { Item, List, PlannerData, Priority, Settings } from "./types";

export const defaultSettings: Settings = { theme: "system", weekStart: 1, reminders: true, leadMinutes: 15 };
export const emptyData = (): PlannerData => ({ version: 1, items: [], lists: [], settings: { ...defaultSettings } });

export const priorities: Priority[] = ["none", "low", "medium", "high", "critical"];
const rank = (p: Priority) => priorities.indexOf(p);

export const startOfDay = (t: number | Date) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
export const addDays = (t: number, n: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
};

export type View = { type: "today" | "appointments" | "tasks" | "calendar" | "archive" | "settings" } ;

/** Overdue means a task past its due time, or an appointment on an earlier day still not ticked off. */
export function isOverdue(i: Item, now: number): boolean {
  if (i.done || i.date === null) return false;
  return i.kind === "task" ? i.date < now : i.date < startOfDay(now);
}

/** Pinned first, then priority, then date (undated last), then oldest first. */
export function compareItems(a: Item, b: Item): number {
  return (
    Number(b.pinned) - Number(a.pinned) ||
    rank(b.priority) - rank(a.priority) ||
    (a.date ?? Infinity) - (b.date ?? Infinity) || // Infinity - Infinity is NaN, which falls through
    a.createdAt - b.createdAt
  );
}

export function itemsFor(view: View, items: Item[], now: number): Item[] {
  const open = items.filter((i) => !i.done);
  const byDate = (a: Item, b: Item) => a.date! - b.date! || a.createdAt - b.createdAt;
  switch (view.type) {
    case "today":
      return open.filter((i) => i.kind === "appointment" && i.date !== null && i.date < addDays(now, 1)).sort(byDate);
    case "appointments":
      return open.filter((i) => i.kind === "appointment" && i.date !== null).sort(byDate);
    case "tasks":
      return open.filter((i) => i.kind === "task").sort(compareItems);
    case "archive":
      return items.filter((i) => i.done && i.kind === "appointment").sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    default:
      return [];
  }
}

/** The filters of Work ▸ Tasks (spec section 31). Appointments are never among them. Newest first by the time each was made: a pin or a priority does not move a task (spec section 33). */
export type TaskShow = "all" | "today" | "pinned" | "done";
export const TASK_SHOWS: [TaskShow, string][] = [["all", "All tasks"], ["today", "Due today"], ["pinned", "Pinned tasks"], ["done", "Done"]];
export function tasksFor(show: TaskShow, items: Item[], now: number): Item[] {
  const tasks = items.filter((i) => i.kind === "task");
  if (show === "done") return tasks.filter((i) => i.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const open = tasks.filter((i) => !i.done).sort((a, b) => b.createdAt - a.createdAt);
  return show === "pinned" ? open.filter((i) => i.pinned) : show === "today" ? open.filter((i) => i.date !== null && i.date < addDays(now, 1)) : open;
}

/** `kind` keeps the search to tasks, or to appointments. `projectName` is the name of an item's project, which is searched too. */
export function searchItems(items: Item[], projectName: (item: Item) => string | null | undefined, query: string, kind?: Item["kind"]): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((i) => {
      if (kind && i.kind !== kind) return false;
      const hay = `${i.title} ${i.notes} ${projectName(i) ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => Number(a.done) - Number(b.done) || compareItems(a, b));
}

/** The weeks (always six) a month grid shows, as start-of-day times. */
export function monthDays(year: number, month: number, weekStart: 0 | 1): number[] {
  const first = new Date(year, month, 1);
  const back = (first.getDay() - weekStart + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - back + i).getTime());
}

/** Items whose reminder falls after `since` and at or before `now`. */
export function dueReminders(data: PlannerData, since: number, now: number): Item[] {
  if (!data.settings.reminders) return [];
  return data.items.filter((i) => {
    if (i.done || i.date === null) return false;
    const at = i.kind === "appointment" ? i.date - data.settings.leadMinutes * 60_000 : i.date;
    return at > since && at <= now;
  });
}

/** Reads a saved or imported file. Throws if it is not planner data; repairs single bad fields. */
export function readData(json: string): PlannerData {
  const raw = JSON.parse(json);
  if (!raw || raw.version !== 1 || !Array.isArray(raw.items)) throw new Error("This is not a planner backup file.");
  // A file of an app without lists has no `lists`; an older file's lists are read, and turned into projects by the caller.
  const lists: List[] = (Array.isArray(raw.lists) ? raw.lists : []).filter((l: any) => l && typeof l.id === "string" && typeof l.name === "string").map((l: any) => ({ id: l.id, name: l.name }));
  const listIds = new Set(lists.map((l) => l.id));
  const seen = new Set<string>();
  const items: Item[] = [];
  for (const i of raw.items) {
    if (!i || typeof i.id !== "string" || typeof i.title !== "string" || seen.has(i.id)) continue;
    seen.add(i.id);
    const date = Number.isFinite(i.date) ? (i.date as number) : null;
    const createdAt = Number.isFinite(i.createdAt) ? i.createdAt : 0;
    items.push({
      id: i.id,
      title: i.title,
      notes: typeof i.notes === "string" ? i.notes : "",
      kind: i.kind === "appointment" && date !== null ? "appointment" : "task",
      date,
      done: i.done === true,
      pinned: i.pinned === true,
      priority: priorities.includes(i.priority) ? i.priority : "none",
      listId: listIds.has(i.listId) ? i.listId : null,
      createdAt,
      doneAt: Number.isFinite(i.doneAt) ? i.doneAt : null,
      ...(typeof i.projectId === "string" && i.projectId ? { projectId: i.projectId } : {}),
      ...(typeof i.sample === "string" && i.sample ? { sample: i.sample } : {}),
    });
  }
  const s = raw.settings ?? {};
  return {
    version: 1,
    items,
    lists,
    settings: {
      theme: ["system", "light", "dark"].includes(s.theme) ? s.theme : defaultSettings.theme,
      weekStart: s.weekStart === 0 ? 0 : 1,
      reminders: s.reminders !== false,
      leadMinutes: [0, 5, 10, 15, 30, 60].includes(s.leadMinutes) ? s.leadMinutes : defaultSettings.leadMinutes,
    },
  };
}
