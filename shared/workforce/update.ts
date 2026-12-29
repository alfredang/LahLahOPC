// CEO Update (spec section 23): what the agents report to the CEO. Read from the run records; nothing is stored.
import { asked } from "./memory";
import { STOPPED, type Run } from "./types";

export type UpdateShow = "all" | "reports" | "tasks" | "problems";
export interface UpdateEntry {
  /** The id of its run. */
  id: string;
  run: Run;
  /** A report comes from a schedule or a scheduled job; everything else is a task. */
  kind: "report" | "task";
  /** The run failed: the entry shows the error. */
  problem: boolean;
  title: string;
  /** When the run ended. */
  at: string;
  /** The first two lines of the answer, or of the error. */
  preview: string;
}

export const SILENT = "[SILENT]";
export const TITLE_MAX = 80;
/** A report that says there is nothing to tell. */
export const saysNothing = (answer: string) => !answer.trim() || answer.trim().toUpperCase().startsWith(SILENT);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const firstLines = (text: string, n = 2) => text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, n).join("\n");

/**
 * The entries, newest first. An entry is the end of a top-level run: its answer, or the problem that stopped it.
 * Not entries: a run that is still going, a chat, an agent looking back, a task the CEO stopped, and an answer that says nothing.
 */
export function updateEntries(runs: Run[], jobName: (jobId: string) => string | undefined = () => undefined): UpdateEntry[] {
  const ids = new Set(runs.map((r) => r.id));
  const entries: UpdateEntry[] = [];
  for (const run of runs) {
    if (run.status === "running" || (run.parentRunId && ids.has(run.parentRunId)) || run.origin === "chat" || run.origin === "review" || run.origin === "onboarding") continue;
    const problem = run.status === "failed";
    if (problem ? run.error === STOPPED : saysNothing(run.output)) continue;
    const task = oneLine(asked(run.input));
    entries.push({
      id: run.id, run, kind: run.origin === "schedule" || run.job ? "report" : "task", problem,
      // A run of a goal's loop is titled by its goal (spec section 36).
      title: run.origin === "goal" ? `Goal: ${run.goalName || /^Goal: (.*)$/m.exec(run.input)?.[1] || "Untitled goal"}` : (run.job && (jobName(run.job) || run.jobName)) || (task.length > TITLE_MAX ? task.slice(0, TITLE_MAX) : task) || "Untitled task",
      at: run.endedAt ?? run.startedAt, preview: firstLines(problem ? run.error || "It failed." : run.output),
    });
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}

export const showsIn = (e: UpdateEntry, show: UpdateShow) => show === "all" || (show === "problems" ? e.problem : show === "reports" ? e.kind === "report" : e.kind === "task");
/** The entries of one filter that have every word of the search in the title, the answer, the error or the agent's name. */
export function filterUpdates(entries: UpdateEntry[], show: UpdateShow, query: string, nameOf: (memberId: string) => string): UpdateEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (!showsIn(e, show)) return false;
    const text = `${e.title}\n${e.run.output}\n${e.run.error}\n${nameOf(e.run.memberId)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The local day of a time, as 2026-12-28. */
export function dayOf(at: string | number | Date): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** The entries by local day, the newest day first. */
export function byDay(entries: UpdateEntry[]): [string, UpdateEntry[]][] {
  const days = new Map<string, UpdateEntry[]>();
  for (const e of entries) days.set(dayOf(e.at), [...(days.get(dayOf(e.at)) ?? []), e]);
  return [...days];
}
/** How many of today's entries have not been opened yet. */
export const unopenedToday = (entries: UpdateEntry[], opened: ReadonlySet<string>, now: number | Date): number =>
  entries.filter((e) => dayOf(e.at) === dayOf(now) && !opened.has(e.id)).length;
