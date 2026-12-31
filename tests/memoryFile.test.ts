// An agent's memory as a file (spec section 48): memory.md with its four parts.
import { describe, expect, it } from "vitest";
import { importSaid, memoryFile, planImport, readMemoryFile } from "../shared/workforce/memoryFile";
import { applyOp } from "../shared/workforce/ops";
import { INSTRUCTION_MAX, type MemoryNote } from "../shared/workforce/types";
import { trio } from "./stub";

const notes: MemoryNote[] = [
  { at: "2026-12-01T00:00:00.000Z", text: "Keep reports to one page", kind: "instruction", why: "The CEO reads on a phone" },
  { at: "2026-12-02T00:00:00.000Z", text: "The office is in Singapore" },
];
const FILE = "# Memory of Mia\n\n## Instructions\n- Keep reports to one page (Why: The CEO reads on a phone)\n\n## Facts\n- The office is in Singapore\n\n## Preferences\n\n## Commitments\n";

describe("memory.md", () => {
  it("writes the four parts, oldest first", () => {
    expect(memoryFile("Mia", notes)).toBe(FILE);
    expect(memoryFile(" ", [{ at: "", text: "Short\n emails", section: "preference", by: "Mia" }, { at: "", text: "Send the quote by Friday", section: "commitment" }, { at: "", text: "Odd", section: "elsewhere" }]))
      .toBe("# Memory of the agent\n\n## Instructions\n\n## Facts\n- Odd\n\n## Preferences\n- Short emails\n\n## Commitments\n- Send the quote by Friday\n");
  });
  it("reads them back", () => {
    expect(readMemoryFile(FILE)).toEqual([{ part: "instruction", text: "Keep reports to one page", why: "The CEO reads on a phone" }, { part: "fact", text: "The office is in Singapore", why: "" }]);
    expect(readMemoryFile("- x\r\n## PREFERENCES\r\n* Short emails\r\nNot an entry\r\n-nor this\r\n## Something else\r\n- left out\r\n### commitments ##\r\n  - Send the quote (by Friday) (Why: It was promised (twice))"))
      .toEqual([{ part: "preference", text: "Short emails", why: "" }, { part: "commitment", text: "Send the quote (by Friday)", why: "It was promised (twice)" }]);
    expect(readMemoryFile("")).toEqual([]);
  });
  it("an import adds what is not there, each once, and counts the rest", () => {
    const entries = readMemoryFile("## Instructions\n- keep reports to ONE page\n- Answer in English\n- Answer in english\n## Facts\n- The shop opens at 7\n- The office is in Singapore\n## Preferences\n- Short emails\n## Commitments\n- Send the quote by Friday\n- Pay the roaster");
    const plan = planImport(notes, entries, INSTRUCTION_MAX);
    expect(plan.add.map((e) => e.text)).toEqual(["Answer in English", "The shop opens at 7", "Short emails", "Send the quote by Friday", "Pay the roaster"]);
    expect([plan.there, plan.full]).toEqual([3, 0]);
    expect(importSaid({ add: [1, 2, 3, 4, 5], there: 2, full: 0 })).toBe("Added 5 entries. 2 were there already.");
    expect(importSaid({ add: [1], there: 1, full: 0 })).toBe("Added 1 entry. 1 was there already.");
    expect(importSaid({ add: [], there: 3, full: 0 })).toBe("Nothing new was added. 3 were there already.");
    expect(importSaid({ add: [1, 2], there: 0, full: 2 })).toBe("Added 2 entries. 2 instructions did not fit: delete one first.");
    const full = planImport(Array.from({ length: INSTRUCTION_MAX - 1 }, (_, i) => ({ at: "", text: `Rule ${i}`, kind: "instruction" as const })), entries, INSTRUCTION_MAX);
    expect(full.add.filter((e) => e.part === "instruction").map((e) => e.text)).toEqual(["keep reports to ONE page"]);
    expect(full.full).toBe(2);
  });
  it("the operation saves them as the CEO's own, and what is there stays as it was", () => {
    const { team, atlas } = trio();
    const first = applyOp(team, { type: "memory.import", id: atlas.id, entries: readMemoryFile(FILE) });
    if (!first.ok) throw new Error(first.error);
    const kept = first.team.members.find((m) => m.id === atlas.id)!.memory!;
    expect(kept).toMatchObject([{ text: "Keep reports to one page", kind: "instruction", why: "The CEO reads on a phone" }, { text: "The office is in Singapore" }]);
    expect(kept.every((n) => !n.by && n.at)).toBe(true);
    const again = applyOp(first.team, { type: "memory.import", id: atlas.id, entries: [...readMemoryFile(FILE), { part: "preference", text: "Short emails", why: "" }, { part: "nonsense" as "fact", text: "Left out", why: "" }] });
    if (!again.ok) throw new Error(again.error);
    const now = again.team.members.find((m) => m.id === atlas.id)!.memory!;
    expect(now.map((n) => [n.text, n.section])).toEqual([["Keep reports to one page", undefined], ["The office is in Singapore", undefined], ["Short emails", "preference"]]);
    expect(now[0].at).toBe(kept[0].at);
    expect(applyOp(team, { type: "memory.import", id: "gone", entries: [] })).toMatchObject({ ok: false, error: "That agent no longer exists." });
  });
});
