// The daily tidy of the memories (spec section 67): once a day an agent reads each memory and takes out what is out of
// date, repeated or too small to matter. Instructions and kept entries never go. All of it is pure: the host runs the
// agent and keeps what went.
import { cleanNote, ceoOf, coordinator, enabledAgent, isOutside, memoryOf } from "./team";
import { EVERYONE, allCrews } from "./teams";
import { MEMORY_MAX_NOTES, cut, partOf, type Keeper, type Member, type MemoryNote, type Skill, type Team } from "./types";

/** A memory is read only when it has this many entries that may go. */
export const TIDY_MIN = 8;
/** The hour, local time, at which the tidy's day starts. */
export const TIDY_HOUR = 4;
export const TIDY_LOG_DAYS = 30;
export const TIDY_LOG_MAX = 200;
export const TIDY_WHY_MAX = 200;
export const MEMORY_FULL = "This memory is full.";

/** Off only when the file says `tidy: false`. */
export const tidyOn = (team: Pick<Team, "memoryRules">) => team.memoryRules?.tidy !== false;

/** Due when there was no tidy yet, or the last one started before the last 04:00, local time. */
export function tidyDue(last: string | undefined | null, now: Date): boolean {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate(), TIDY_HOUR);
  const start = day.getTime() <= now.getTime() ? day : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, TIDY_HOUR);
  const at = last ? Date.parse(last) : NaN;
  return !Number.isFinite(at) || at < start.getTime();
}

/** A fact, a preference or a commitment that is not kept. */
export const mayGo = (n: MemoryNote) => n.kind !== "instruction" && !n.keep;

export interface TidyTarget {
  level: "everyone" | "project" | "team" | "me";
  keeper: Keeper;
  /** The company's name is empty. */
  name: string;
  /** `<memory>` in the message. */
  label: string;
  /** The agent that reads it. */
  readerId: string;
  memory: MemoryNote[];
}

/**
 * The memories to read, in order: the company's, each project's that is not archived, each team's, each agent's own.
 * One is read when it has 8 entries or more that may go, and one of its entries was saved after `since` (all count
 * without it). The company's, a project's and a team's are read by the coordinator; an agent's own by that agent, when
 * it is Active. Without a reader a memory is left.
 */
export function tidyTargets(team: Team, since?: string | null): TidyTarget[] {
  const from = since ? Date.parse(since) : NaN;
  const lead = coordinator(team), ceo = ceoOf(team);
  const all: (Omit<TidyTarget, "readerId"> & { readerId: string | undefined })[] = [
    ...(ceo ? [{ level: "everyone" as const, keeper: ceo.id, name: "", label: "the company's memory, shared by every agent", readerId: lead?.id, memory: ceo.memory ?? [] }] : []),
    ...(team.projects ?? []).filter((p) => !p.archived).map((p) => ({ level: "project" as const, keeper: { project: p.id }, name: p.name, label: `the memory of the project ${p.name}`, readerId: lead?.id, memory: p.memory ?? [] })),
    ...allCrews(team).filter((c) => c.id !== EVERYONE).map((c) => ({ level: "team" as const, keeper: { team: c.id }, name: c.name, label: `the memory of the team ${c.name}`, readerId: lead?.id, memory: memoryOf(team, { team: c.id }) ?? [] })),
    ...team.members.filter((m) => m.kind === "agent").map((m) => ({ level: "me" as const, keeper: m.id, name: m.name, label: "your own memory", readerId: enabledAgent(m) && !isOutside(m) && m.memoryOff !== true ? m.id : undefined, memory: m.memory ?? [] })),
  ];
  return all.filter((t): t is TidyTarget => !!t.readerId && t.memory.filter(mayGo).length >= TIDY_MIN
    && (!Number.isFinite(from) || t.memory.some((n) => Date.parse(n.at) > from)));
}

const line = (n: MemoryNote) => `${n.at.slice(0, 10)}, ${partOf(n)}${n.keep ? ", kept" : ""}: ${n.text}${n.why ? ` (Why: ${n.why})` : ""}`;
/** The entries that are numbered in the message, oldest first. */
export const tidyNumbered = (memory: MemoryNote[]) => memory.filter(mayGo)
  .map((n, i) => ({ n, i, t: Date.parse(n.at) })).sort((a, b) => (a.t || 0) - (b.t || 0) || a.i - b.i).map((x) => x.n);

/** What the agent reads. `today` is `2027-01-01`. */
export function tidyMessage(label: string, memory: MemoryNote[], today: string): string {
  const stays = memory.filter((n) => !mayGo(n)), goes = tidyNumbered(memory);
  return [
    "This is the daily tidy of a memory, not a task. Do no work and use no tools.",
    `The memory: ${label}\nToday is ${today}.`,
    `## Stays as it is\n${stays.length ? stays.map((n) => `- ${line(n)}`).join("\n") : "Nothing."}`,
    `## May go\n${goes.map((n, i) => `${i + 1}. ${line(n)}`).join("\n")}`,
    [
      "## What to do",
      "A memory holds only what will matter in a later task. Decide for each numbered entry:",
      "- Remove it when it is out of date, was about one task only, says what another entry already says, or is too small to matter.",
      "- Merge entries that say the same thing, or parts of one thing, into one entry in plain words.",
      "- Leave everything else. When you are not sure, leave it.",
    ].join("\n"),
    [
      "Answer with one JSON object and nothing else:",
      '{"remove": [{"n": 1, "why": "out of date"}], "merge": [{"n": [2, 5], "note": "The one entry that replaces them"}]}',
      "Both lists may be empty.",
    ].join("\n"),
  ].join("\n\n");
}

export interface TidyPlan { remove: { n: number; why: string }[]; merge: { n: number[]; note: string }[] }

/**
 * Reads the agent's answer for `count` numbered entries. Null when nothing may change: the answer cannot be read, or
 * more than half of the entries would go. A plan with two empty lists is an answer that takes nothing out.
 */
export function readTidy(answer: string, count: number): TidyPlan | null {
  const from = answer.indexOf("{"), to = answer.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(answer.slice(from, to + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { remove, merge } = raw as { remove?: unknown; merge?: unknown };
  const used = new Set<number>();
  const take = (v: unknown): number | null => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > count || used.has(v)) return null;
    used.add(v);
    return v;
  };
  const plan: TidyPlan = { remove: [], merge: [] };
  for (const item of Array.isArray(remove) ? remove : []) {
    const isObject = !!item && typeof item === "object" && !Array.isArray(item);
    const n = take(isObject ? (item as { n?: unknown }).n : item);
    const why = isObject ? (item as { why?: unknown }).why : "";
    if (n !== null) plan.remove.push({ n, why: cut(typeof why === "string" ? why.replace(/\s+/g, " ").trim() : "", TIDY_WHY_MAX) });
  }
  for (const item of Array.isArray(merge) ? merge : []) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const note = cleanNote((item as { note?: unknown }).note), list = (item as { n?: unknown }).n;
    if (!note || !Array.isArray(list)) continue;
    // A merge that is dropped does not use up its numbers.
    const before = new Set(used);
    const numbers = list.map(take).filter((n): n is number => n !== null).sort((a, b) => a - b);
    if (numbers.length < 2) {
      used.clear();
      for (const n of before) used.add(n);
      continue;
    }
    plan.merge.push({ n: numbers, note });
  }
  const gone = plan.remove.length + plan.merge.reduce((sum, m) => sum + m.n.length - 1, 0);
  return gone > Math.floor(count / 2) ? null : plan;
}

/** An entry that went, as it was, with the reason or the note it was merged into. */
export interface TidyWent { note: MemoryNote; why?: string; into?: string }
/** One tidy of one memory, kept on the device for 30 days. */
export interface TidyRecord {
  /** When this memory was tidied. */
  at: string;
  /** The `memoryTidiedAt` of the pass it was part of. */
  pass: string;
  level: TidyTarget["level"];
  keeper: Keeper;
  name: string;
  removed: number;
  merged: number;
  went: TidyWent[];
}

const same = (a: MemoryNote, b: MemoryNote) => a.text === b.text && a.at === b.at;

/**
 * Applies a plan to the memory as it is now. `numbered` are the entries as the message numbered them; each is found
 * again by its text and date, and one that changed or went since is left: a removal of it is skipped, and a merge is
 * applied only when every one of its entries is still there.
 */
export function applyTidy(memory: MemoryNote[], numbered: MemoryNote[], plan: TidyPlan): { memory: MemoryNote[]; went: TidyWent[]; removed: number; merged: number } {
  let next = [...memory];
  const went: TidyWent[] = [];
  let removed = 0, merged = 0;
  const find = (n: number) => {
    const was = numbered[n - 1];
    return was ? next.findIndex((x) => mayGo(x) && same(x, was)) : -1;
  };
  for (const { n, why } of plan.remove) {
    const at = find(n);
    if (at < 0) continue;
    went.push({ note: next[at], ...(why ? { why } : {}) });
    next.splice(at, 1);
    removed++;
  }
  for (const { n, note } of plan.merge) {
    const places = n.map(find);
    if (places.some((p) => p < 0) || new Set(places).size !== places.length) continue;
    const parts = places.map((p) => next[p]);
    const newest = parts.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)).at;
    const { why: _why, ...first } = parts[0];
    const made: MemoryNote = { ...first, text: note, at: newest };
    for (const part of parts) went.push({ note: part, into: note });
    next[places[0]] = made;
    const others = new Set(places.slice(1));
    next = next.filter((_, i) => !others.has(i));
    merged++;
  }
  return { memory: next, went, removed, merged };
}

/** The log without what is older than 30 days, the newest 200 tidies, oldest first. */
export function keepTidyLog(log: TidyRecord[], now: number): TidyRecord[] {
  return log.filter((r) => now - Date.parse(r.at) <= TIDY_LOG_DAYS * 86_400_000).slice(-TIDY_LOG_MAX);
}

/**
 * Adds an entry that went again as it was, at the place its date gives. The same memory when the same text is there;
 * "full" when there is no room.
 */
export function putBack(memory: MemoryNote[], note: MemoryNote): MemoryNote[] | "full" {
  const text = note.text.trim().toLowerCase();
  if (memory.some((n) => n.text.trim().toLowerCase() === text)) return memory;
  if (memory.length >= MEMORY_MAX_NOTES) return "full";
  const at = Date.parse(note.at);
  const place = memory.findIndex((n) => Date.parse(n.at) > at);
  return place < 0 ? [...memory, note] : [...memory.slice(0, place), note, ...memory.slice(place)];
}

/** "3 removed, 1 merged", "1 removed", "2 merged", "nothing to take out". */
export function tidyCounts(removed: number, merged: number): string {
  return [...(removed ? [`${removed} removed`] : []), ...(merged ? [`${merged} merged`] : [])].join(", ") || "nothing to take out";
}

/** What an agent learnt by itself (spec section 66): the entries it saved itself and the skills it wrote. */
export function learntLine(team: Pick<Team, "skills">, member: Pick<Member, "id" | "memory">): string {
  const entries = (member.memory ?? []).filter((n) => !!n.by).length;
  const skills = team.skills.filter((s: Skill) => s.learnedBy === member.id).length;
  if (!entries && !skills) return "Nothing learnt by itself yet.";
  return `Learnt by itself: ${entries} ${entries === 1 ? "entry" : "entries"} and ${skills} ${skills === 1 ? "skill" : "skills"}.`;
}
