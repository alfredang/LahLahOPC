// The execution log (Tasks ▸ Execution): every run as single events, newest first. Read from the run records; nothing is stored.
import { EARLIER } from "./channels";
import { duration, seconds } from "./live";
import { memberName } from "./team";
import { EVERYONE, crewById } from "./teams";
import { isReview, isTidy, type Card, type Run, type RunStep, type Team } from "./types";

export type LogEvent = "Started" | "Tool" | "Hand-off" | "Note" | "Finished" | "Failed";
export type LogShow = "all" | "running" | "failed";
/** `taskId` is the top-level task the event belongs to. */
export interface LogLine { id: string; taskId: string; memberId: string; at: string; event: LogEvent; title: string; detail: string }

/** How a review run is named wherever runs are shown. */
export const LOOKING_BACK = "Looking back at this task";
const STEP: Record<RunStep["kind"], LogEvent> = { tool: "Tool", handoff: "Hand-off", note: "Note" };
const later = (a: string, b: string | null) => (b && b > a ? b : a);
/** Webhooks are sent when a run has ended, so their notes come after its last line. */
const afterEnd = (s: RunStep) => s.kind === "note" && s.title.startsWith('Webhook "');

const PERSON = "card:";
/** A card for a person, seen as a task: it waits for them from the day it was made until it is done. */
export const isPersonal = (run: Run) => run.id.startsWith(PERSON);
export const personalTask = (card: Card): Run => {
  const done = card.status === "done";
  return {
    id: PERSON + card.id, parentRunId: null, memberId: card.assigneeId!, origin: "card", input: [card.title, card.detail.trim()].filter(Boolean).join("\n\n"), output: done ? card.result : "",
    status: done ? "succeeded" : "running", error: "", steps: [], startedAt: card.createdAt, endedAt: done ? card.updatedAt : null, direct: true, ...(card.itemId ? { itemId: card.itemId } : {}),
  };
};
const isPerson = (team: Team, id: string | null) => team.members.some((m) => m.id === id && m.kind === "human");
export const personalTasks = (team: Team): Run[] => team.cards.filter((c) => isPerson(team, c.assigneeId)).map(personalTask);
/** The runs and the tasks of people, newest first. */
export const allTasks = (team: Team, runs: Run[]): Run[] => {
  const people = personalTasks(team);
  return people.length ? [...people.reverse(), ...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)) : runs;
};

/** Who a task was given to: a team, or one agent. A schedule and a webhook belong to an agent. */
export function assignedTo(team: Team, run: Run): string {
  if (run.direct || (run.origin !== "task" && run.origin !== "card")) return memberName(team, run.memberId) || "A removed member";
  const crew = crewById(team, run.teamId);
  return crew.id === (run.teamId ?? EVERYONE) ? crew.name : "A removed team";
}

/** When a run ended: null while it runs. One cut off by closing the app has no real end, so it is its last event. */
export function endOf(run: Run, runs: Run[]): string | null {
  if (run.status === "running") return null;
  // An agent looking back comes after the task, and is not part of it.
  const times = [...run.steps.filter((s) => !afterEnd(s)).map((s) => s.at), ...runs.filter((r) => r.parentRunId === run.id && !isReview(r)).map((r) => endOf(r, runs) ?? r.startedAt)];
  return times.reduce(later, later(run.startedAt, run.endedAt));
}

/** "Started 09:02 · Ended 09:07 · 4 min 38 s", in local time. Dates are added when they are not the day of `near`. */
export function runTimes(run: Run, end: string | null, near: string | number, open = "Running"): string {
  const day = (at: string | number) => new Date(at).toDateString();
  const when = (at: string, dated: boolean) => { const d = new Date(at); return `${dated ? `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date(near).getFullYear() ? "" : ` ${d.getFullYear()}`} ` : ""}${logTime(at).slice(0, 5)}`; };
  const over = end !== null && day(end) !== day(run.startedAt);
  return [`Started ${when(run.startedAt, over || day(run.startedAt) !== day(near))}`, end ? `Ended ${when(end, over)}` : open, duration(seconds(run.startedAt, end ?? near))].join(" · ");
}

/** The events of the runs that pass the filters, newest first. `runs` is as stored: newest first. `to` says who a task was given to. */
export function executionLog(runs: Run[], { task = "", member = "", show = "all" as LogShow, to }: { task?: string; member?: string; show?: LogShow; to?(top: Run): string } = {}): LogLine[] {
  const ids = new Set(runs.map((r) => r.id));
  const tasks: Run[] = [];
  const children = new Map<string, Run[]>(), reviews = new Map<string, Run[]>();
  for (const r of [...runs].reverse()) {
    // The daily tidy of a memory is not a task (spec section 67).
    if (isTidy(r)) continue;
    if (!r.parentRunId || !ids.has(r.parentRunId)) tasks.push(r);
    else if (isReview(r)) reviews.set(r.parentRunId, [...(reviews.get(r.parentRunId) ?? []), r]);
    else children.set(r.parentRunId, [...(children.get(r.parentRunId) ?? []), r]);
  }
  const all: LogLine[] = [];
  for (const top of tasks) {
    if (task && top.id !== task) continue;
    const lines: LogLine[] = [];
    const states = new Set<Run["status"]>();
    /** Adds a run in the order things happened, since times are whole seconds; returns the time of its last event. */
    const add = (run: Run): string => {
      if (!isReview(run)) states.add(run.status);
      const line = (key: string | number, at: string, event: LogEvent, title: string, detail: string) =>
        lines.push({ id: `${run.id}:${key}`, taskId: top.id, memberId: run.memberId, at, event, title, detail });
      const step = (s: RunStep) => line(run.steps.indexOf(s), s.at, STEP[s.kind] ?? "Note", s.title, s.detail);
      const waiting = [...(children.get(run.id) ?? [])];
      let last = run.startedAt;
      line("start", run.startedAt, "Started", isReview(run) ? LOOKING_BACK : run === top && to ? `Assigned to ${to(run)}` : "", isReview(run) ? "" : run.input.split(EARLIER)[0]);
      for (const s of run.steps.filter((x) => !afterEnd(x))) {
        // A hand-off is written down when its answer is back, so the run it started comes first.
        if (s.kind === "handoff" && waiting[0] && waiting[0].startedAt <= s.at) last = later(last, add(waiting.shift()!));
        step(s);
        last = later(last, s.at);
      }
      for (const c of waiting) last = later(last, add(c));
      // A run cut off by closing the app has no real end time, so it ends after its last event.
      if (run.status !== "running") {
        last = later(last, run.endedAt);
        const failed = run.status === "failed";
        line("end", last, failed ? "Failed" : "Finished", runTimes(run, last, last), failed ? run.error : run.output);
      }
      run.steps.filter(afterEnd).forEach(step);
      // The agent looking back at this run: after its last line, and no part of how long the task took.
      for (const r of reviews.get(run.id) ?? []) add(r);
      return last;
    };
    add(top);
    if (show === "all" || states.has(show)) all.push(...lines);
  }
  return all.filter((l) => !member || l.memberId === member).sort((a, b) => a.at.localeCompare(b.at)).reverse();
}

/** How many events the runs have, before any filter. */
export const logSize = (runs: Run[]) => runs.reduce((n, r) => n + (isTidy(r) ? 0 : 1 + r.steps.length + (r.status === "running" ? 0 : 1)), 0);

const two = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** HH:MM:SS on this computer's clock. */
export const logTime = (at: string) => { const d = new Date(at); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(":"); };
/** Today, Yesterday or 27 Dec 2026. */
export function logDay(at: string, now: Date): string {
  const d = new Date(at);
  const same = (back: number) => d.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).toDateString();
  return same(0) ? "Today" : same(1) ? "Yesterday" : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
/** The lines as plain text, one event per line. */
export const logText = (lines: LogLine[], name: (memberId: string) => string) => lines.map((l) => {
  const d = new Date(l.at);
  const text = [l.title, l.detail].map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ");
  return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${logTime(l.at)}`, name(l.memberId), l.event, text].filter(Boolean).join("  ");
}).join("\n");

/** Shapes of well-known keys and tokens, for one that is not stored in the app. */
const KEY_SHAPES = /\b(?:sk-|gh[opsu]_|github_pat_|xox[abprs]-|ya29\.|1\/\/|AIza|tvly-|ntn_|eyJ[\w-]+\.)[\w.\-/]{8,}|\bBearer\s+[\w.~+/=-]{8,}/g;
const REMOVED = "[key removed]";
/** A log line without keys and tokens: the ones the app holds, whole or cut off at the end, and anything that looks like one. */
export function withoutKeys(line: string, secrets: string[]): string {
  for (const secret of secrets) {
    for (const form of new Set([secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])) line = line.split(form).join(REMOVED);
    // A long step is cut at a fixed length, which may leave the first part of one.
    for (let n = secret.length - 1; n >= 8; n--) if (line.endsWith(secret.slice(0, n))) { line = line.slice(0, -n) + REMOVED; break; }
  }
  return line.replace(KEY_SHAPES, REMOVED);
}
