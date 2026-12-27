// The execution log (Tasks ▸ Execution): every run as single events, newest first. Read from the run records; nothing is stored.
import { duration, seconds } from "./live";
import type { Run, RunStep } from "./types";

export type LogEvent = "Started" | "Tool" | "Hand-off" | "Note" | "Finished" | "Failed";
export type LogShow = "all" | "running" | "failed";
/** `taskId` is the top-level task the event belongs to. */
export interface LogLine { id: string; taskId: string; memberId: string; at: string; event: LogEvent; title: string; detail: string }

const STEP: Record<RunStep["kind"], LogEvent> = { tool: "Tool", handoff: "Hand-off", note: "Note" };
const later = (a: string, b: string | null) => (b && b > a ? b : a);
/** Webhooks are sent when a run has ended, so their notes come after its last line. */
const afterEnd = (s: RunStep) => s.kind === "note" && s.title.startsWith('Webhook "');

/** The events of the runs that pass the filters, newest first. `runs` is as stored: newest first. */
export function executionLog(runs: Run[], { task = "", member = "", show = "all" as LogShow } = {}): LogLine[] {
  const ids = new Set(runs.map((r) => r.id));
  const tasks: Run[] = [];
  const children = new Map<string, Run[]>();
  for (const r of [...runs].reverse()) {
    if (!r.parentRunId || !ids.has(r.parentRunId)) tasks.push(r);
    else children.set(r.parentRunId, [...(children.get(r.parentRunId) ?? []), r]);
  }
  const all: LogLine[] = [];
  for (const top of tasks) {
    if (task && top.id !== task) continue;
    const lines: LogLine[] = [];
    const states = new Set<Run["status"]>();
    /** Adds a run in the order things happened, since times are whole seconds; returns the time of its last event. */
    const add = (run: Run): string => {
      states.add(run.status);
      const line = (key: string | number, at: string, event: LogEvent, title: string, detail: string) =>
        lines.push({ id: `${run.id}:${key}`, taskId: top.id, memberId: run.memberId, at, event, title, detail });
      const step = (s: RunStep) => line(run.steps.indexOf(s), s.at, STEP[s.kind] ?? "Note", s.title, s.detail);
      const waiting = [...(children.get(run.id) ?? [])];
      let last = run.startedAt;
      line("start", run.startedAt, "Started", "", run.input);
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
        if (run.status === "failed") line("end", last, "Failed", "", run.error);
        else line("end", last, "Finished", duration(seconds(run.startedAt, run.endedAt ?? last)), run.output);
      }
      run.steps.filter(afterEnd).forEach(step);
      return last;
    };
    add(top);
    if (show === "all" || states.has(show)) all.push(...lines);
  }
  return all.filter((l) => !member || l.memberId === member).sort((a, b) => a.at.localeCompare(b.at)).reverse();
}

/** How many events the runs have, before any filter. */
export const logSize = (runs: Run[]) => runs.reduce((n, r) => n + 1 + r.steps.length + (r.status === "running" ? 0 : 1), 0);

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
