import { addDays, startOfDay } from "../shared/planner";

export const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function when(t: number, now: number): string {
  const day = startOfDay(t);
  const today = startOfDay(now);
  const label = day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : day === addDays(today, -1) ? "Yesterday"
    : new Date(t).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
  return `${label}, ${time(t)}`;
}

/** The value a datetime-local field wants, in local time. */
export function toField(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear()).padStart(4, "0")}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const firstLink = (text: string) => /https?:\/\/[^\s<>"]+/i.exec(text)?.[0].replace(/[).,;]+$/, "") ?? null;
export const isMeeting = (url: string) => /\/\/([\w-]+\.)*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com)\//i.test(url);
