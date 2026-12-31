// An agent's memory as a file (spec section 48, "The memory as a file"): `memory.md` with its four parts. Pure.
import { PARTS, partOf, type MemoryNote, type Part } from "./types";

export const MEMORY_FILE_MAX = 200_000;
const HEADINGS: Record<Part, string> = { instruction: "Instructions", fact: "Facts", preference: "Preferences", commitment: "Commitments" };
export interface MemoryEntry { part: Part; text: string; why: string }

/** The memory as text: a heading for each part, an entry on a line, oldest first. */
export function memoryFile(name: string, notes: MemoryNote[]): string {
  const line = (n: MemoryNote) => `- ${n.text.replace(/\s+/g, " ").trim()}${n.why?.trim() ? ` (Why: ${n.why.replace(/\s+/g, " ").trim()})` : ""}`;
  return [`# Memory of ${name.trim() || "the agent"}`, ...PARTS.map((part) => [`## ${HEADINGS[part]}`, ...notes.filter((n) => partOf(n) === part).map(line)].join("\n"))].join("\n\n") + "\n";
}

/** The entries of such a file. A line under another heading, or one that is no list entry, is left out. */
export function readMemoryFile(text: string): MemoryEntry[] {
  const found: MemoryEntry[] = [];
  let part: Part | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(), heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      part = PARTS.find((p) => HEADINGS[p].toLowerCase() === heading[1].toLowerCase()) ?? null;
      continue;
    }
    const entry = /^[-*]\s+(.+)$/.exec(line);
    if (!part || !entry) continue;
    const why = /^(.*\S)\s+\(Why: (.*)\)$/.exec(entry[1]);
    found.push({ part, text: (why ? why[1] : entry[1]).trim(), why: why ? why[2].trim() : "" });
  }
  return found;
}

/** What an import adds to a memory: the entries it has not, each once; and how many it has, and how many instructions do not fit. */
export function planImport(memory: MemoryNote[], entries: MemoryEntry[], instructionMax: number): { add: MemoryEntry[]; there: number; full: number } {
  const has = new Set(memory.map((n) => n.text.trim().toLowerCase()));
  let room = instructionMax - memory.filter((n) => n.kind === "instruction").length, there = 0, full = 0;
  const add: MemoryEntry[] = [];
  for (const e of entries) {
    const key = e.text.trim().toLowerCase();
    if (!key) continue;
    if (has.has(key)) there++;
    else if (e.part === "instruction" && room <= 0) full++;
    else {
      if (e.part === "instruction") room--;
      has.add(key);
      add.push(e);
    }
  }
  return { add, there, full };
}

const count = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);
/** "Added 5 entries. 2 were there already." */
export function importSaid(plan: { add: unknown[]; there: number; full: number }): string {
  return [
    plan.add.length ? `Added ${count(plan.add.length)}.` : "Nothing new was added.",
    ...(plan.there ? [plan.there === 1 ? "1 was there already." : `${plan.there} were there already.`] : []),
    ...(plan.full ? [`${plan.full === 1 ? "1 instruction did" : `${plan.full} instructions did`} not fit: delete one first.`] : []),
  ].join(" ");
}
