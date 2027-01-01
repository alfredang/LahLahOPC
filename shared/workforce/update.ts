// CEO Update (spec sections 23 and 39): what the agents report to the CEO. Read from the run records; nothing is stored.
import { asked } from "./memory";
import { headline, plainLine, readReport, showsUpdate, tellingOf, topicsByName, type Telling, type Topic } from "./telling";
import { STOPPED, type Run, type Team } from "./types";

export type UpdateShow = "all" | Topic | "tasks";
export interface UpdateEntry {
  /** The id of its run; a second thing of the same report has `#2` after it. */
  id: string;
  run: Run;
  /** A report comes from a schedule or a scheduled job; everything else is a task. */
  kind: "report" | "task";
  /** The run failed: the entry shows the error. */
  problem: boolean;
  /** What the report found; the task for a task; the job for a report that failed. */
  title: string;
  /** The name of the job, when the title is what it found. */
  source: string;
  /** The title is a `CEO:` line of the report. */
  point: boolean;
  /** How many more findings a report without `CEO:` lines has. */
  more: number;
  topics: Topic[];
  /** When the run ended. */
  at: string;
  /** The first two lines of the answer, or of the error. Empty when the title says it already. */
  preview: string;
  /** The answer without its `CEO:` lines. */
  text: string;
}

export const SILENT = "[SILENT]";
export const TITLE_MAX = 80;
/** A report that says there is nothing to tell. */
export const saysNothing = (answer: string) => { const a = answer.trim().toUpperCase(); return !a || a.startsWith(SILENT) || a.endsWith(`\n${SILENT}`); };
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const firstLines = (text: string, n = 2) => text.split("\n").map((l) => plainLine(l)).filter(Boolean).slice(0, n).join("\n");
/** The same sentence again within two days is told once, whichever job says it: the first time. */
const REPEAT_MS = 2 * 86_400_000;

/** What the app knows of a job now: its name, and what it tells the CEO. */
export interface JobNow { name?: string; telling?: Telling }
export const jobsNow = (team: Team) => {
  const jobs = new Map(team.members.flatMap((m) => m.schedules).map((s) => [s.id, { name: s.name.trim(), telling: tellingOf(s) }]));
  return (id: string): JobNow | undefined => jobs.get(id);
};
/**
 * The entries, newest first. An entry is the end of a top-level run: each thing its report has for the CEO, its answer, or the
 * problem that stopped it. Not entries: a run that is still going, a chat, an agent looking back, a task the CEO stopped, an answer
 * that says nothing, a report with nothing for the CEO, and what the setting of its job leaves out.
 */
export function updateEntries(runs: Run[], jobNow: (jobId: string) => JobNow | undefined = () => undefined): UpdateEntry[] {
  const ids = new Set(runs.map((r) => r.id));
  const entries: UpdateEntry[] = [];
  for (const run of runs) {
    if (run.status === "running" || (run.parentRunId && ids.has(run.parentRunId)) || run.origin === "chat" || run.origin === "review" || run.origin === "tidy" || run.origin === "onboarding" || run.origin === "retraining") continue;
    // A scan the CEO started is not in CEO Update (spec section 74): its proposals wait on the Company Ontology page.
    if (run.origin === "ontology-scan") continue;
    const problem = run.status === "failed", isReport = !!run.job || run.origin === "schedule", job = run.job ? jobNow(run.job) : undefined;
    const { points, text } = isReport ? readReport(run.output, run.startedAt) : { points: null, text: run.output.trim() };
    if (problem ? run.error === STOPPED : saysNothing(text) || points?.length === 0) continue;
    if (isReport && !showsUpdate(job?.telling ?? "everything", problem)) continue;
    const task = oneLine(asked(run.input));
    // A run of a goal's loop is titled by its goal (spec section 36).
    const name = run.origin === "goal" ? `Goal: ${run.goalName || /^Goal: (.*)$/m.exec(run.input)?.[1] || "Untitled goal"}` : (run.job && (job?.name || run.jobName)) || (task.length > TITLE_MAX ? task.slice(0, TITLE_MAX) : task) || "Untitled task";
    const entry: UpdateEntry = {
      id: run.id, run, kind: isReport ? "report" : "task", problem, title: name, source: "", point: false, more: 0, topics: problem ? ["risk"] : [],
      at: run.endedAt ?? run.startedAt, preview: problem ? run.error || "It failed." : firstLines(text), text,
    };
    if (!isReport || problem) { entries.push(entry); continue; }
    const told = (points ?? []).filter((p) => p.text);
    if (told.length > 0) { entries.push(...told.map((p, i) => ({ ...entry, id: i === 0 ? run.id : `${run.id}#${i + 1}`, title: p.text, source: name, point: true, topics: p.topics, preview: "" }))); continue; }
    const topics = points ? [...new Set(points.flatMap((p) => p.topics))] : topicsByName(name), found = headline(text);
    entries.push({ ...entry, topics, ...(found ? { title: found.text, more: found.more, source: name, preview: "" } : {}) });
  }
  const shown = new Map<string, number>();
  const kept = [...entries].sort((a, b) => a.at.localeCompare(b.at)).filter((e) => {
    if (!e.point) return true;
    const key = e.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" "), before = shown.get(key), at = Date.parse(e.at);
    if (before !== undefined && at - before < REPEAT_MS) return false;
    shown.set(key, at);
    return true;
  });
  const keep = new Set(kept);
  return entries.filter((e) => keep.has(e)).sort((a, b) => b.at.localeCompare(a.at));
}
/** What the jobs told the CEO in the last two days, for the next run of any of them. */
export const toldBefore = (runs: Run[], jobNow: (jobId: string) => JobNow | undefined, now: number): string[] =>
  updateEntries(runs, jobNow).filter((e) => e.source && now - Date.parse(e.at) < REPEAT_MS).slice(0, 40).map((e) => e.title);

export const showsIn = (e: UpdateEntry, show: UpdateShow) => show === "all" || (show === "tasks" ? e.kind === "task" : e.topics.includes(show));
/** The entries of one filter that have every word of the search in the title, the job, the answer, the error or the agent's name. */
export function filterUpdates(entries: UpdateEntry[], show: UpdateShow, query: string, nameOf: (memberId: string) => string): UpdateEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (!showsIn(e, show)) return false;
    const text = `${e.title}\n${e.source}\n${e.run.output}\n${e.run.error}\n${nameOf(e.run.memberId)}`.toLowerCase();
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
