export type Kind = "task" | "appointment";
export type Priority = "none" | "low" | "medium" | "high" | "critical";

export interface Item {
  id: string;
  title: string;
  notes: string;
  kind: Kind;
  /** Due time or start time, in milliseconds. Appointments always have one. */
  date: number | null;
  done: boolean;
  pinned: boolean;
  priority: Priority;
  listId: string | null;
  /** The project a task belongs to (spec section 31). Left out when there is none. */
  projectId?: string;
  createdAt: number;
  doneAt: number | null;
}

export interface List {
  id: string;
  name: string;
}

export interface Settings {
  theme: "system" | "light" | "dark";
  weekStart: 0 | 1;
  reminders: boolean;
  /** Minutes before an appointment starts. */
  leadMinutes: number;
}

export interface PlannerData {
  version: 1;
  items: Item[];
  lists: List[];
  settings: Settings;
}
