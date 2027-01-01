// An agent's own memory as its own file, the switch and Delete all memory (spec section 68). Pure: the host reads and
// writes the files.
import { MEMORY_FILE_MAX, memoryFile, readMemoryFile } from "./memoryFile";
import { cleanNote } from "./team";
import { INSTRUCTION_MAX, MEMORY_MAX_NOTES, type Member, type MemoryNote } from "./types";

export const AGENTS_FILE = "AGENTS.md";
/** What a tool answers while the agent's own memory is off. */
export const MEMORY_OFF = "Your own memory is switched off. The CEO can switch it on on your page, under Memory.";
export const MEMORY_SWITCH = "Use its own memory";
export const MEMORY_SWITCH_HINT = "Off: this agent reads nothing from its own memory and saves nothing to it. The entries stay. The company's memory and the memories of its projects and teams are not changed by this.";
export const AGENTS_FILE_LINE = "Kept in AGENTS.md on this computer. Change the file and the memory follows.";

/** Off only when the file says `memoryOff: true`. */
export const memoryIsOff = (member: Pick<Member, "memoryOff"> | null | undefined) => member?.memoryOff === true;

/** What Delete all memory asks first. */
export function deleteAllAsk(name: string, count: number, kept: number): { title: string; text: string } {
  const also = kept === 0 ? "" : count === 1 ? ", the kept one too" : ", the kept ones too";
  return { title: `Delete all of ${name.trim() || "the agent"}'s memory?`, text: `${count === 1 ? "1 entry" : `${count} entries`}${also}. This cannot be undone.` };
}

/** The text of an agent's AGENTS.md: its own memory as a memory.md writes it. */
export const agentsFileText = (member: Pick<Member, "name" | "memory">) => memoryFile(member.name, member.memory ?? []);

/**
 * What to do with one agent's file. `file` is its text (null when there is none), `memory` the text the memory gives
 * now, `last` what this device wrote or took in last (null at first).
 */
export function agentsDecide(file: string | null, memory: string, last: string | null): "nothing" | "write" | "take" {
  if (file === memory) return "nothing";
  if (file === null || last === null || file === last) return "write";
  return "take";
}

const HEADING = /^#{1,6}\s+(instructions|facts|preferences|commitments)\s*#*$/i;

/**
 * The memory a file changed by hand gives. Null when the file is not taken in: it is over 200 KB or has none of the
 * four headings. An entry the memory has stays as it was, in the part and with the reason of the file; a new one is
 * the CEO's own, dated `now`; one the file no longer has is gone. What stayed comes first, in its order.
 * `last` is what this device wrote or took in last: an entry that is in neither `last` nor the file was saved while the
 * file was being changed (an agent's new note, or one from another device), and stays.
 */
export function takeIn(text: string, memory: MemoryNote[], now: string, last?: string | null): MemoryNote[] | null {
  if (text.length > MEMORY_FILE_MAX || !text.split(/\r?\n/).some((line) => HEADING.test(line.trim()))) return null;
  const key = (t: string) => t.trim().toLowerCase();
  const seen = new Set<string>(), stayed = new Map<MemoryNote, MemoryNote>(), added: MemoryNote[] = [];
  let instructions = 0, all = 0;
  for (const entry of readMemoryFile(text)) {
    const k = key(entry.text), clean = cleanNote(entry.text);
    if (!k || !clean || seen.has(k)) continue;
    // Past the instructions a memory holds (40) or 100 entries in all, an entry is left out.
    if (all >= MEMORY_MAX_NOTES || (entry.part === "instruction" && instructions >= INSTRUCTION_MAX)) continue;
    seen.add(k);
    all++;
    if (entry.part === "instruction") instructions++;
    const old = memory.find((n) => key(n.text) === k && !stayed.has(n));
    const { kind: _kind, section: _section, why: _why, ...rest } = old ?? { at: now, text: clean };
    const why = cleanNote(entry.why);
    const note: MemoryNote = {
      ...rest,
      ...(entry.part === "instruction" ? { kind: "instruction" as const } : {}),
      ...(entry.part === "preference" || entry.part === "commitment" ? { section: entry.part } : {}),
      ...(why ? { why } : {}),
    };
    if (old) stayed.set(old, note);
    else added.push(note);
  }
  const written = last ? new Set(readMemoryFile(last).map((e) => key(e.text))) : null;
  const since = (n: MemoryNote) => !!written && !written.has(key(n.text)) && !seen.has(key(n.text));
  return [...memory.flatMap((n) => stayed.get(n) ?? (since(n) ? [n] : [])), ...added];
}
