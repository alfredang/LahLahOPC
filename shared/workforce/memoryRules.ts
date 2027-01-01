// How long the company remembers, and what is kept for good (spec section 56). The CEO sets a time for the whole
// company and, where an agent needs another, one for that agent. Instructions and kept entries never go by age.
import { cut, type MemoryNote, type MemoryRules, type Member, type Team } from "./types";

/** How long an entry is kept when nobody chose. */
export const MEMORY_MONTHS = 6;
export const MEMORY_MONTHS_MAX = 120;
/** What the screens offer; 0 is never. Another number in the file is offered too. */
export const MONTH_CHOICES = [0, 1, 3, 6, 12, 24];
export const MEMORY_RULES_MAX = 1000;
/** Kept notes in one memory. With the 40 instructions there is always room for new notes. */
export const KEPT_MAX = 40;
export const KEPT_FULL = `There is room for ${KEPT_MAX} kept entries, and it is full.`;
/** What an agent is told when it tries to change a kept entry. */
export const KEPT_BY_CEO = "The CEO keeps that entry. Say in your answer what should change.";
/** What the CEO is told when they delete one that is still kept. */
export const STILL_KEPT = "This entry is kept. Switch Keep off first.";
/** Within this many days of its end an entry says when it goes. */
export const SOON_DAYS = 30;

const DAY = 86_400_000;
const validMonths = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MEMORY_MONTHS_MAX;

/** The rules as they are kept in the file, or undefined when they say nothing. A field this app does not know stays. */
export function cleanRules(raw: unknown): MemoryRules | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { months, text, tidy, ...rest } = raw as MemoryRules & { tidy?: unknown };
  const words = typeof text === "string" ? cut(text.trim(), MEMORY_RULES_MAX).trim() : "";
  // Only `tidy: false` says something (spec section 67): the tidy is on when it is left out.
  const out: MemoryRules = { ...rest, ...(validMonths(months) ? { months } : {}), ...(words ? { text: words } : {}), ...(tidy === false ? { tidy: false as const } : {}) };
  return Object.keys(out).length ? out : undefined;
}
/** A team without rules is written without the key, as an older app wrote it. */
export function withMemoryRules<T extends { memoryRules?: MemoryRules }>(holder: T, raw: unknown): T {
  const { memoryRules: _old, ...rest } = holder;
  const rules = cleanRules(raw);
  return { ...rest, ...(rules ? { memoryRules: rules } : {}) } as T;
}

/** The time that holds for the company, its projects and its teams, or for an agent's own memory. 0 is never. */
export const companyMonths = (team: Pick<Team, "memoryRules">): number => team.memoryRules?.months ?? MEMORY_MONTHS;
export const monthsFor = (team: Pick<Team, "memoryRules">, member?: Pick<Member, "kind" | "memoryRules"> | null): number =>
  (member?.kind === "agent" ? member.memoryRules?.months : undefined) ?? companyMonths(team);
/** "Never", "1 month", "6 months". */
export const monthsText = (n: number) => (n === 0 ? "Never" : n === 1 ? "1 month" : `${n} months`);

/** When an entry goes, or null when it does not go by age: calendar months later in UTC, on the month's last day when it has no such day. */
export function endOf(note: MemoryNote, months: number): number | null {
  const at = Date.parse(note.at);
  if (!months || note.kind === "instruction" || note.keep || !Number.isFinite(at)) return null;
  const from = new Date(at), end = new Date(at);
  end.setUTCDate(1);
  end.setUTCMonth(from.getUTCMonth() + months);
  end.setUTCDate(Math.min(from.getUTCDate(), new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  return end.getTime();
}
/** When an entry goes, only when that is within 30 days. */
export function goesSoon(note: MemoryNote, months: number, now: number): number | null {
  const end = endOf(note, months);
  return end !== null && end - now <= SOON_DAYS * DAY ? end : null;
}

/** Every memory of the company through one function: an agent's own with its time, all the others with the company's. */
function eachMemory(team: Team, keep: (memory: MemoryNote[], months: number) => MemoryNote[]): Team {
  const company = companyMonths(team);
  const holder = <T extends { memory?: MemoryNote[] }>(h: T, months: number): T => {
    if (!h.memory) return h;
    const memory = keep(h.memory, months);
    if (memory.length === h.memory.length) return h;
    const { memory: _old, ...rest } = h;
    return { ...rest, ...(memory.length ? { memory } : {}) } as T;
  };
  const next: Team = { ...team, members: team.members.map((m) => holder(m, monthsFor(team, m))) };
  if (team.projects) next.projects = team.projects.map((p) => holder(p, company));
  if (team.teamMemory) {
    const lists = Object.entries(team.teamMemory).map(([id, list]) => [id, keep(list, company)] as const).filter(([, list]) => list.length);
    if (lists.length) next.teamMemory = Object.fromEntries(lists);
    else delete next.teamMemory;
  }
  return next;
}
/** Deletes every entry whose time has ended. The same team when there is none. */
export function pruneMemory(team: Team, now: number): { team: Team; gone: number } {
  let gone = 0;
  const next = eachMemory(team, (memory, months) => memory.filter((n) => {
    const end = endOf(n, months), stays = end === null || end > now;
    if (!stays) gone++;
    return stays;
  }));
  return gone ? { team: next, gone } : { team, gone };
}
/** How many entries go in the next 30 days, over all levels. */
export function goingSoon(team: Team, now: number): number {
  return pruneMemory(team, now + SOON_DAYS * DAY).gone;
}
/** How many entries a change of the time would delete at once. `memberId` null is the company's time; `months` null takes an agent's own time away. */
export function goneWith(team: Team, memberId: string | null, months: number | null, now: number): number {
  return pruneMemory(changeRules(team, memberId, { months }), now).gone;
}
/** Sets the time or the CEO's text, for the company or for one agent. What is not given stays. */
export function changeRules(team: Team, memberId: string | null, to: { months?: number | null; text?: string; tidy?: boolean }): Team {
  const changed = (old: MemoryRules | undefined) => {
    const { months, text, tidy, ...rest } = old ?? {};
    // The switch of the daily tidy is the company's only.
    const on = memberId === null && to.tidy !== undefined ? to.tidy : tidy !== false;
    return { ...rest, months: to.months === undefined ? months : to.months ?? undefined, text: to.text === undefined ? text : to.text, ...(on ? {} : { tidy: false }) };
  };
  if (memberId === null) return withMemoryRules(team, changed(team.memoryRules));
  return { ...team, members: team.members.map((m) => (m.id === memberId && m.kind === "agent" ? withMemoryRules(m, changed(m.memoryRules)) : m)) };
}

/** What an agent reads about the rules, at the end of "Using your memory". */
export function rulesText(team: Team, member: Member): string {
  const company = companyMonths(team), own = monthsFor(team, member);
  const again = "Save one again when it is still true.";
  const after = (n: number) => (n ? `are deleted ${monthsText(n)} after they were saved, unless the CEO keeps them.` : "are not deleted because of their age.");
  const lines = [
    own === company
      ? own ? `- Facts, preferences and commitments ${after(own)} ${again}` : "- Nothing is deleted because of its age."
      : `- Your own facts, preferences and commitments ${after(own)} Those of a project, a team and the company ${company ? `are deleted after ${monthsText(company)}.` : after(0)} ${again}`,
    "- An entry marked kept stays as it is. Do not replace or forget it.",
  ];
  const all = team.memoryRules?.text ?? "", mine = member.kind === "agent" ? member.memoryRules?.text ?? "" : "";
  return [
    lines.join("\n"),
    ...(all ? [`### The CEO's rules for the memory\n${all}`] : []),
    ...(mine ? [`### The CEO's rules for your own memory\n${all ? "These win over the rules above.\n" : ""}${mine}`] : []),
  ].join("\n\n");
}
