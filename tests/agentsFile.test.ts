// Spec section 68: an agent's own memory as its own AGENTS.md, the switch, and Delete all memory. Pure logic, the
// engine against the local fake provider, and the store in a folder of its own. No real API, no real key.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceStore } from "../electron/workforceStore";
import { AGENTS_FILE, MEMORY_OFF, agentsDecide, agentsFileText, deleteAllAsk, takeIn } from "../shared/workforce/agentsFile";
import { Engine } from "../shared/workforce/engine";
import { tidyTargets } from "../shared/workforce/memoryTidy";
import { applyOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, parseTeam, serializeTeam } from "../shared/workforce/team";
import type { Member, MemoryNote, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, toolCall, toolMessages, type Stub } from "./stub";

const note = (text: string, at: string, more: Partial<MemoryNote> = {}): MemoryNote => ({ at: `${at}T00:00:00Z`, text, ...more });
const human = newMember("human", { id: "ceo", name: "Sam", role: "Owner", builtinTools: [] });
const agent = (id: string, patch: Partial<Member> = {}) => newMember("agent", { id, name: id[0].toUpperCase() + id.slice(1), managerId: "ceo", model: { provider: "openai", model: "stub", effort: "" }, ...patch });
const teamOf = (members: Member[], patch: Partial<Team> = {}): Team => ({ ...emptyTeam(), members, ...patch });
const facts = (n: number) => Array.from({ length: n }, (_, i) => note(`Fact ${i + 1}`, "2026-11-01"));
const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });
const chats = (s: Stub) => s.seen.filter((r) => r.path.endsWith("/chat/completions"));

describe("spec section 68: the switch", () => {
  it("is off only for memoryOff true, which is written back", () => {
    const file = (memoryOff: unknown) => JSON.stringify({ ...JSON.parse(serializeTeam(teamOf([human, agent("mia")]))), members: [human, { ...agent("mia"), memoryOff }] });
    const off = parseTeam(file(true));
    expect(off.members[1].memoryOff).toBe(true);
    expect(JSON.parse(serializeTeam(off)).members[1].memoryOff).toBe(true);
    for (const value of [false, "yes"]) {
      const on = parseTeam(file(value));
      expect(on.members[1].memoryOff).toBeUndefined();
      expect("memoryOff" in JSON.parse(serializeTeam(on)).members[1]).toBe(false);
    }
  });

  it("keeps the agent's own memory out of the prompt and out of the tidy", () => {
    const memory = [note("Keep reports to one page", "2026-10-01", { kind: "instruction" }), ...facts(9)];
    const on = agent("mia", { memory }), off = { ...on, memoryOff: true as const };
    const now = new Date("2027-01-01T00:00:00Z");
    expect(systemPrompt(teamOf([human, on]), on, now)).toContain("## Your memory");
    expect(systemPrompt(teamOf([human, on]), on, now)).toContain("## Standing instructions for you");
    const text = systemPrompt(teamOf([human, off]), off, now);
    expect(text).not.toContain("## Your memory");
    expect(text).not.toContain("## Standing instructions for you");
    expect(text).not.toContain("Fact 1");
    expect(tidyTargets(teamOf([human, on])).map((t) => t.level)).toEqual(["me"]);
    expect(tidyTargets(teamOf([human, off]))).toEqual([]);
  });

  it("refuses the tools on its own memory and leaves the shared ones working", async () => {
    const mia = agent("mia", { memoryOff: true, memory: [note("The office is in Singapore", "2026-11-01")] });
    const steps = [
      toolCall("remember", { note: "x" }),
      toolCall("remember", { note: "Invoices go out on Fridays", for: "everyone" }),
      toolCall("memory_read", { level: "me" }),
      toolCall("recall", { query: "office", level: "me" }),
      toolCall("recall", { query: "office Singapore" }),
      toolCall("forget", { text: "office is in" }),
      toolCall("remember", { note: "The office is in Penang", replaces: "office is in" }),
    ];
    const stub = await serve((req) => ({ json: steps[toolMessages(req).length] ?? say("ok") }));
    stubs.push(stub);
    const host = fakeHost(teamOf([human, mia]), stub.url);
    await new Engine(host).start("mia", "Note this", "task").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    expect(results).toEqual([MEMORY_OFF, "Saved to memory for everyone.", MEMORY_OFF, MEMORY_OFF, "Nothing found. Try other words.", MEMORY_OFF, MEMORY_OFF]);
    expect(MEMORY_OFF).toBe("Your own memory is switched off. The CEO can switch it on on your page, under Memory.");
    expect(host.current.members.find((m) => m.id === "mia")!.memory).toEqual(mia.memory);
    expect(host.current.members.find((m) => m.id === "ceo")!.memory!.map((n) => n.text)).toEqual(["Invoices go out on Fridays"]);
  });
});

describe("spec section 68: Delete all memory", () => {
  it("asks with the count and the kept ones", () => {
    expect(deleteAllAsk("Mia", 12, 2)).toEqual({ title: "Delete all of Mia's memory?", text: "12 entries, the kept ones too. This cannot be undone." });
    expect(deleteAllAsk("Mia", 1, 1).text).toBe("1 entry, the kept one too. This cannot be undone.");
    expect(deleteAllAsk("Mia", 3, 0).text).toBe("3 entries. This cannot be undone.");
  });

  it("removes every entry of the agent's own memory, kept or not", () => {
    const mia = agent("mia", { memory: [note("Rule", "2026-10-01", { kind: "instruction" }), note("Kept", "2026-11-01", { keep: true }), note("Fact", "2026-11-02")] });
    const team = teamOf([{ ...human, memory: [note("Handbook", "2026-10-01")] }, mia]);
    const done = applyOp(team, { type: "memory.deleteAll", id: "mia" }, null);
    expect(done.ok && done.team.members[1].memory).toBeUndefined();
    expect(done.ok && done.team.members[0].memory).toHaveLength(1);
    expect(applyOp(team, { type: "memory.deleteAll", id: "ceo" }, null).ok).toBe(false);
  });
});

describe("spec section 68: AGENTS.md", () => {
  it("decides by the file, the memory and what was written last", () => {
    expect(agentsDecide("a", "a", null)).toBe("nothing");
    expect(agentsDecide(null, "a", null)).toBe("write");
    expect(agentsDecide("a", "b", "a")).toBe("write");
    expect(agentsDecide("c", "b", "a")).toBe("take");
    expect(agentsDecide("c", "b", null)).toBe("write");
  });

  it("takes a file in: what stays keeps its date, by and keep; what is new is the CEO's own; the rest goes", () => {
    const memory = [note("Alpha", "2026-11-02", { keep: true, by: "Mia" }), note("Beta", "2026-11-03")];
    const file = "# Memory of Mia\n\n## Instructions\n\n## Facts\n\n## Preferences\n- alpha (Why: new reason)\n- Gamma\n- GAMMA\n\n## Commitments\n";
    expect(takeIn(file, memory, "2027-01-01T00:00:00Z")).toEqual([
      { at: "2026-11-02T00:00:00Z", text: "Alpha", keep: true, by: "Mia", section: "preference", why: "new reason" },
      { at: "2027-01-01T00:00:00Z", text: "Gamma", section: "preference" },
    ]);
  });

  it("keeps an entry that was saved while the file was being changed", () => {
    const last = agentsFileText({ name: "Mia", memory: [note("Alpha", "2026-11-02"), note("Beta", "2026-11-03")] });
    const memory = [note("Alpha", "2026-11-02"), note("Beta", "2026-11-03"), note("Saved meanwhile", "2026-12-30", { by: "Mia" })];
    const file = "## Facts\n- Alpha\n- Delta\n";
    expect(takeIn(file, memory, "2027-01-01T00:00:00Z", last)!.map((n) => n.text)).toEqual(["Alpha", "Saved meanwhile", "Delta"]);
    expect(takeIn(file, memory, "2027-01-01T00:00:00Z")!.map((n) => n.text)).toEqual(["Alpha", "Delta"]);
  });

  it("does not take in a file without a heading or over 200 KB, and empties the memory for one with headings only", () => {
    const memory = [note("Alpha", "2026-11-02")];
    expect(takeIn("hello", memory, "2027-01-01T00:00:00Z")).toBeNull();
    expect(takeIn(`## Facts\n- ${"x".repeat(200_001)}`, memory, "2027-01-01T00:00:00Z")).toBeNull();
    expect(takeIn(agentsFileText({ name: "Mia", memory: [] }), memory, "2027-01-01T00:00:00Z")).toEqual([]);
  });

  it("leaves out what is past the 40 instructions a memory holds, or 100 entries", () => {
    const file = `## Instructions\n${Array.from({ length: 45 }, (_, i) => `- Rule ${i + 1}`).join("\n")}\n## Facts\n${Array.from({ length: 120 }, (_, i) => `- Fact ${i + 1}`).join("\n")}\n`;
    const taken = takeIn(file, [], "2027-01-01T00:00:00Z")!;
    expect([taken.filter((n) => n.kind === "instruction").length, taken.length]).toEqual([40, 100]);
  });

  it("the store writes each agent's file, takes a hand edit in, and removes the folder of an agent that is gone", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-agents-"));
    const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(`enc:${s}`), decrypt: (b: Buffer) => b.toString().slice(4) };
    const store = new WorkforceStore(dir, cipher);
    store.load();
    const mia = agent("mia", { memory: [note("Alpha", "2026-11-02", { keep: true }), note("Beta", "2026-11-03")] });
    store.setTeam(teamOf([human, mia, agent("noah")]));
    const file = path.join(dir, "agents", "mia", AGENTS_FILE);
    // Nothing is written before the team file was read well.
    expect(fs.existsSync(file)).toBe(false);
    store.agentsFilesOn = true;
    expect(store.syncAgentsFiles()).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe("# Memory of Mia\n\n## Instructions\n\n## Facts\n- Alpha\n- Beta\n\n## Preferences\n\n## Commitments\n");
    expect(fs.existsSync(path.join(dir, "agents", "noah", AGENTS_FILE))).toBe(true);
    expect(fs.existsSync(path.join(dir, "agents", "ceo"))).toBe(false);

    // A change of the memory writes the file again.
    const added = applyOp(store.team, { type: "memory.add", id: "mia", text: "Gamma" }, null);
    if (!added.ok) throw new Error(added.error);
    store.setTeam(added.team);
    expect(fs.readFileSync(file, "utf8")).toContain("- Gamma");

    // A change of the file by hand is taken in, and the file is written again as the memory gives it.
    fs.writeFileSync(file, "# Memory of Mia\n\n## Facts\n- Alpha\n\n## Preferences\n-   Short   emails\n");
    expect(store.syncAgentsFiles("2027-01-01T00:00:00Z")).toBe(true);
    expect(store.team.members.find((m) => m.id === "mia")!.memory).toEqual([
      { at: "2026-11-02T00:00:00Z", text: "Alpha", keep: true },
      { at: "2027-01-01T00:00:00Z", text: "Short emails", section: "preference" },
    ]);
    expect(fs.readFileSync(file, "utf8")).toBe("# Memory of Mia\n\n## Instructions\n\n## Facts\n- Alpha\n\n## Preferences\n- Short emails\n\n## Commitments\n");
    expect(store.syncAgentsFiles()).toBe(false);

    // A file that is no memory is written again, and a file that was deleted too.
    fs.writeFileSync(file, "hello");
    expect(store.syncAgentsFiles()).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toContain("- Short emails");
    fs.rmSync(file);
    store.syncAgentsFiles();
    expect(fs.existsSync(file)).toBe(true);

    // What this device wrote last is kept on the device: another start does not take the same file in again.
    const again = new WorkforceStore(dir, cipher);
    again.load();
    again.agentsFilesOn = true;
    expect(again.syncAgentsFiles()).toBe(false);
    expect(again.exportText()).not.toContain("agents-files");

    // An agent that is gone takes its folder with it.
    store.setTeam({ ...store.team, members: store.team.members.filter((m) => m.id !== "noah") });
    expect(fs.existsSync(path.join(dir, "agents", "noah"))).toBe(false);
    expect(fs.existsSync(file)).toBe(true);
    fs.rmSync(dir, { recursive: true });
  });
});
