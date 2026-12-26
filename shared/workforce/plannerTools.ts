// The two planner tools agents can use. They read and write the same planner data as the window.
import { addDays } from "../planner";
import type { Item, List, PlannerData } from "../types";

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Open to-dos and the next `days` of appointments, as compact JSON. */
export function plannerList(data: PlannerData, days: unknown, now: number): string {
  const span = Math.min(60, Math.max(1, Number.isFinite(days) ? Math.floor(days as number) : 7));
  const until = addDays(now, span);
  const names = new Map(data.lists.map((l) => [l.id, l.name]));
  const project = (i: Item) => (i.listId && names.has(i.listId) ? { project: names.get(i.listId)! } : {});
  const todos = data.items
    .filter((i) => !i.done && i.kind === "task")
    .sort((a, b) => (a.date ?? Infinity) - (b.date ?? Infinity) || a.createdAt - b.createdAt)
    .map((i) => ({ title: i.title, ...(i.date !== null ? { due: stamp(i.date) } : {}), ...(i.priority !== "none" ? { priority: i.priority } : {}), ...project(i) }));
  const appointments = data.items
    .filter((i) => !i.done && i.kind === "appointment" && i.date !== null && i.date >= now && i.date < until)
    .sort((a, b) => a.date! - b.date!)
    .map((i) => ({ title: i.title, at: stamp(i.date!), ...project(i) }));
  return JSON.stringify({ todos, appointments, days: span });
}

/** Local `yyyy-MM-dd` or `yyyy-MM-dd HH:mm`. A date alone means 09:00 for an appointment and end of day for a to-do. */
export function parsePlannerDate(text: string, kind: "task" | "appointment"): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = m[4] === undefined ? (kind === "appointment" ? 9 : 23) : Number(m[4]);
  const mi = m[5] === undefined ? (kind === "appointment" ? 0 : 59) : Number(m[5]);
  const date = new Date(y, mo - 1, d, h, mi);
  // Reject 2026-02-31 and 25:00, which Date would quietly roll over.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== mi) return null;
  return date.getTime();
}

export type PlannerAdd = { ok: true; data: PlannerData; message: string } | { ok: false; error: string };

export function plannerAdd(data: PlannerData, input: Record<string, unknown>, now: number): PlannerAdd {
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 500) : "";
  if (!title) return { ok: false, error: "A title is needed." };
  if (input.kind !== "task" && input.kind !== "appointment") return { ok: false, error: 'kind must be "task" or "appointment".' };
  const kind = input.kind;
  let date: number | null = null;
  if (typeof input.date === "string" && input.date.trim()) {
    date = parsePlannerDate(input.date, kind);
    if (date === null) return { ok: false, error: "date must be yyyy-MM-dd or yyyy-MM-dd HH:mm." };
  }
  if (kind === "appointment" && date === null) return { ok: false, error: "An appointment needs a date (yyyy-MM-dd HH:mm)." };
  // The project by name, any case; a name no project has yet creates it.
  const wanted = typeof input.project === "string" ? input.project.trim().slice(0, 80) : "";
  let lists = data.lists, list: List | undefined, created = false;
  if (wanted) {
    list = lists.find((l) => l.name.trim().toLowerCase() === wanted.toLowerCase());
    if (!list) {
      list = { id: crypto.randomUUID(), name: wanted };
      lists = [...lists, list];
      created = true;
    }
  }
  const item: Item = { id: crypto.randomUUID(), title, notes: "", kind, date, done: false, pinned: false, priority: "none", listId: list?.id ?? null, createdAt: now, doneAt: null };
  const what = kind === "task" ? "to-do" : "appointment";
  const tail = list ? ` ${created ? "New project" : "Project"}: ${list.name}.` : "";
  return { ok: true, data: { ...data, lists, items: [...data.items, item] }, message: `Added the ${what} "${title}"${date !== null ? ` for ${stamp(date)}` : ""}.${tail}` };
}
