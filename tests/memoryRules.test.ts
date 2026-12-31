// Spec section 56: rules for the memory, and an allow list of tools and skills with switches. The test vectors of the spec.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, type Cipher } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import { accountsText } from "../shared/workforce/agentAccounts";
import { allowed, cleanSwitchedOff, placeOf, put } from "../shared/workforce/allowList";
import { Engine } from "../shared/workforce/engine";
import { levelText, levelsFor } from "../shared/workforce/memory";
import { KEPT_BY_CEO, KEPT_FULL, STILL_KEPT, cleanRules, endOf, goesSoon, goingSoon, goneWith, monthsFor, pruneMemory, rulesText } from "../shared/workforce/memoryRules";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { addMemory, allLearnedSkills, emptyTeam, newConnector, newMember, newSkill, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import { EVERYONE, crewById } from "../shared/workforce/teams";
import type { Member, MemoryNote, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, toolCall, toolMessages } from "./stub";

const NOW = Date.parse("2026-12-31T00:00:00Z");
const fact = (text: string, at = "2026-01-01T00:00:00Z", more: Partial<MemoryNote> = {}): MemoryNote => ({ at, text, ...more });
const human = newMember("human", { id: "ceo", name: "Sam", role: "Owner", builtinTools: [] });
const agent = (id: string, patch: Partial<Member> = {}) => newMember("agent", { id, name: id[0].toUpperCase() + id.slice(1), managerId: "ceo", model: { provider: "openai", model: "stub", effort: "" }, ...patch });
const teamOf = (members: Member[], patch: Partial<Team> = {}): Team => ({ ...emptyTeam(), members, ...patch });
const does = (team: Team, op: TeamOp): Team => { const r = applyOp(team, op); if (!r.ok) throw new Error(r.error); return r.team; };
const says = (team: Team, op: TeamOp) => { const r = applyOp(team, op); return r.ok ? "" : r.error; };
const texts = (team: Team, id: string) => (team.members.find((m) => m.id === id)?.memory ?? []).map((n) => n.text);
const cleanUp: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanUp.splice(0)) await f(); });

describe("how long an entry is kept", () => {
  it("is 6 months unless the CEO chose, and a value that is no time is left out", () => {
    expect(monthsFor(emptyTeam())).toBe(6);
    expect(cleanRules({ months: 0 })).toEqual({ months: 0 });
    expect(cleanRules({ months: 7 })).toEqual({ months: 7 });
    for (const months of [-1, 2.5, 121, "3", null]) expect(cleanRules({ months })).toBeUndefined();
    expect(cleanRules({ text: "  " })).toBeUndefined();
    expect(cleanRules({ text: " Be brief.\nNo names. " })).toEqual({ text: "Be brief.\nNo names." });
    expect(cleanRules({ text: "x".repeat(1200) })!.text).toHaveLength(1000);
    const file = JSON.parse(serializeTeam(emptyTeam()));
    expect("memoryRules" in file).toBe(false);
    const kept = parseTeam(JSON.stringify({ ...file, memoryRules: { months: 3, text: "Be brief.", later: 1 }, members: [human, { ...agent("nova"), memoryRules: { months: 0 } }, { ...human, id: "p", managerId: "ceo", memoryRules: { months: 1 } }] }));
    expect([kept.memoryRules, kept.members[1].memoryRules, kept.members[2].memoryRules]).toEqual([{ months: 3, text: "Be brief.", later: 1 }, { months: 0 }, undefined]);
    expect(parseTeam(serializeTeam(kept))).toEqual(kept);
  });

  it("ends calendar months later, on the month's last day when it has no such day", () => {
    const end = (at: string, months = 6) => new Date(endOf(fact("x", at), months)!).toISOString();
    expect(end("2026-06-30T10:00:00Z")).toBe("2026-12-30T10:00:00.000Z");
    expect(end("2026-08-31T10:00:00Z")).toBe("2027-02-28T10:00:00.000Z");
    expect(end("2027-08-31T10:00:00Z")).toBe("2028-02-29T10:00:00.000Z");
    const team = teamOf([human, agent("nova", { memory: [fact("old", "2026-06-30T10:00:00Z")] })]);
    const at = Date.parse("2026-12-30T10:00:00Z");
    expect([pruneMemory(team, at - 1000).gone, pruneMemory(team, at).gone]).toEqual([0, 1]);
    expect(pruneMemory(team, at - 1000).team).toBe(team);
    expect("memory" in pruneMemory(team, at).team.members[1]).toBe(false);
  });

  it("never deletes an instruction, a kept entry or one whose date cannot be read", () => {
    const memory = [fact("rule", undefined, { kind: "instruction" }), fact("old"), fact("kept", undefined, { keep: true }), fact("likes", undefined, { section: "preference" }), fact("new", "2026-12-01T00:00:00Z"), fact("odd", "soon")];
    const { team, gone } = pruneMemory(teamOf([human, agent("nova", { memory })]), NOW);
    expect([gone, texts(team, "nova")]).toEqual([2, ["rule", "kept", "new", "odd"]]);
  });

  it("the company's time holds for the handbook, projects and teams, and an agent may have its own", () => {
    const memory = [fact("x", "2026-11-01T00:00:00Z")];
    const team = teamOf([{ ...human, memory }, agent("nova", { memory, memoryRules: { months: 1 } }), agent("quill", { memory, memoryRules: { months: 0 } })],
      { memoryRules: { months: 6 }, projects: [{ id: "p", name: "Launch", memory }], teamMemory: { "dept:sales": memory } });
    const after = pruneMemory(team, NOW);
    expect(after.gone).toBe(1);
    expect([texts(after.team, "ceo"), texts(after.team, "nova"), texts(after.team, "quill"), after.team.projects![0].memory!.length, after.team.teamMemory!["dept:sales"].length]).toEqual([["x"], [], ["x"], 1, 1]);
    // With one month for the company, all of its levels go too, and an empty list leaves the file.
    const all = pruneMemory({ ...team, memoryRules: { months: 1 } }, NOW);
    expect([all.gone, "teamMemory" in all.team, "memory" in all.team.projects![0]]).toEqual([4, false, false]);
  });

  it("says what goes soon, and what a shorter time deletes at once", () => {
    const team = teamOf([human, agent("nova", { memory: [fact("a", "2026-07-15T00:00:00Z"), fact("b", "2026-12-01T00:00:00Z")] })]);
    expect(goingSoon(team, NOW)).toBe(1);
    expect(goesSoon(team.members[1].memory![0], 6, NOW)).toBe(Date.parse("2027-01-15T00:00:00Z"));
    expect(goesSoon(team.members[1].memory![1], 6, NOW)).toBeNull();
    expect([goneWith(team, null, 3, NOW), goneWith(team, "nova", 1, NOW), goneWith(team, "nova", 0, NOW)]).toEqual([1, 1, 0]);
  });

  it("the CEO's change of the time deletes what is over at once, and keeps the text", () => {
    const team = teamOf([human, agent("nova", { memory: [fact("a", "2001-01-01T00:00:00Z", { keep: true }), fact("b", "2001-01-01T00:00:00Z")] })], { memoryRules: { months: 0, text: "Be brief." } });
    const next = does(team, { type: "memory.rules", id: null, months: 6 });
    expect([texts(next, "nova"), next.memoryRules]).toEqual([["a"], { months: 6, text: "Be brief." }]);
    const own = does(next, { type: "memory.rules", id: "nova", months: 3, text: "Only prices." });
    expect(own.members[1].memoryRules).toEqual({ months: 3, text: "Only prices." });
    expect(does(own, { type: "memory.rules", id: "nova", months: null }).members[1].memoryRules).toEqual({ text: "Only prices." });
    expect(says(team, { type: "memory.rules", id: null, months: 500 })).toBe("Choose a time from 1 to 120 months, or never.");
    expect(says(team, { type: "memory.rules", id: "ceo", months: 3 })).toBe("That agent no longer exists.");
    // The editor cannot put older rules back.
    expect(does(own, { type: "member.save", member: next.members[1] }).members[1].memoryRules).toEqual({ months: 3, text: "Only prices." });
  });

  it("the app deletes what is over when it starts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-"));
    cleanUp.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (d) => d.toString() };
    const store = new WorkforceStore(dir, cipher);
    store.setTeam(teamOf([human, agent("nova", { memory: [fact("old", "2001-01-01T00:00:00Z"), fact("kept", "2001-01-01T00:00:00Z", { keep: true })] })]));
    const planner = emptyData();
    const host = new WorkforceHost({ store, planner: { get: () => planner, set: () => {} }, send: () => {}, deviceName: "Test", fetch, appVersion: "0", warning: null } as any);
    cleanUp.push(() => host.stop());
    await host.start();
    expect(texts(store.team, "nova")).toEqual(["kept"]);
    expect(readTeam(JSON.parse(fs.readFileSync(path.join(dir, "workforce.json"), "utf8"))).members[1].memory).toHaveLength(1);
  });
});

describe("a kept entry", () => {
  it("is not dropped to make room", () => {
    const memory = [fact("kept", undefined, { keep: true }), fact("rule", undefined, { kind: "instruction" }), ...Array.from({ length: 98 }, (_, i) => fact(`n${i}`))];
    const saved = addMemory(teamOf([human, agent("nova", { memory })]), "nova", "new", "2026-12-31T00:00:00Z");
    if (!saved || saved === "full") throw new Error("not saved");
    expect(texts(saved.team, "nova").slice(0, 3)).toEqual(["kept", "rule", "n1"]);
    expect(texts(saved.team, "nova")).toHaveLength(100);
  });

  it("is deleted only after Keep is off, survives an edit and a move, and Clear all leaves it", () => {
    let team = teamOf([human, agent("nova", { memory: ["a", "b", "c", "d", "e"].map((t) => fact(t)) })]);
    const note = (text: string) => team.members[1].memory!.find((n) => n.text === text)!;
    team = does(team, { type: "memory.keep", id: "nova", note: note("a"), keep: true });
    team = does(team, { type: "memory.keep", id: "nova", note: note("b"), keep: true });
    expect(says(team, { type: "memory.drop", id: "nova", note: note("a") })).toBe(STILL_KEPT);
    team = does(team, { type: "memory.edit", id: "nova", note: note("a"), text: "a2", section: "commitment" });
    expect(note("a2")).toEqual({ ...fact("a2"), section: "commitment", keep: true });
    expect(texts(does(team, { type: "memory.drop", id: "nova", note: null }), "nova")).toEqual(["a2", "b"]);
    team = does(team, { type: "memory.keep", id: "nova", note: note("b"), keep: false });
    expect("keep" in note("b")).toBe(false);
    expect(texts(does(team, { type: "memory.drop", id: "nova", note: note("b") }), "nova")).not.toContain("b");
  });

  it("there is room for 40, and an instruction does not count", () => {
    const memory = [...Array.from({ length: 40 }, (_, i) => fact(`k${i}`, undefined, { keep: true })), fact("more"), fact("rule", undefined, { kind: "instruction" })];
    const team = teamOf([human, agent("nova", { memory })]);
    expect(says(team, { type: "memory.keep", id: "nova", note: memory[40], keep: true })).toBe(KEPT_FULL);
    const kept = does(team, { type: "memory.keep", id: "nova", note: memory[41], keep: true });
    expect(says(kept, { type: "memory.edit", id: "nova", note: memory[41], text: "rule", section: "fact" })).toBe(KEPT_FULL);
  });

  it("no agent forgets or replaces it, and saving it again keeps it with a new date", async () => {
    const calls: [string, unknown][] = [["forget", { text: "Shop closes" }], ["remember", { note: "Shop closes at ten", replaces: "closes at nine" }], ["remember", { note: "shop closes at nine" }], ["memory_read", { level: "me" }]];
    const stub = await serve((req) => ({ json: req.body.messages[0].content.includes("review of a task") ? say("Nothing to save.") : toolMessages(req).length < calls.length ? toolCall(...calls[toolMessages(req).length]) : say("Done.") }));
    cleanUp.push(() => stub.close());
    const host = fakeHost(teamOf([human, agent("nova", { memory: [fact("Shop closes at nine", undefined, { keep: true })] })]), stub.url);
    await new Engine(host).start("nova", "Tidy up.", "task").done;
    const results = toolMessages(stub.seen.find((r) => toolMessages(r).length === calls.length)!).map((m) => m.content);
    expect(results.slice(0, 3)).toEqual([KEPT_BY_CEO, KEPT_BY_CEO, "Saved to memory."].map((t) => expect.stringContaining(t)));
    expect(results[3]).toContain("- 2026-12-24, fact, kept: shop closes at nine");
    expect(host.current.members[1].memory).toEqual([{ at: "2026-12-24T02:00:00Z", text: "shop closes at nine", by: "Nova", keep: true }]);
  });

  it("is named in memory_read", () => {
    const team = teamOf([human, agent("nova", { memory: [fact("a", undefined, { keep: true }), fact("b")] })]);
    expect(levelText(levelsFor(team, team.members[1], crewById(team, EVERYONE))[0])).toBe("- 2026-01-01, fact, kept: a\n- 2026-01-01, fact: b");
  });
});

describe("what an agent is told", () => {
  const nova = agent("nova");
  it("the time, a kept entry, and the CEO's rules", () => {
    expect(rulesText(teamOf([human, nova]), nova)).toBe("- Facts, preferences and commitments are deleted 6 months after they were saved, unless the CEO keeps them. Save one again when it is still true.\n- An entry marked kept stays as it is. Do not replace or forget it.");
    expect(rulesText(teamOf([human, nova], { memoryRules: { months: 0 } }), nova)).toMatch(/^- Nothing is deleted because of its age\.\n- An entry/);
    const own = { ...nova, memoryRules: { months: 1, text: "Only prices." } };
    const text = rulesText(teamOf([human, own], { memoryRules: { text: "Be brief." } }), own);
    expect(text).toContain("- Your own facts, preferences and commitments are deleted 1 month after they were saved, unless the CEO keeps them. Those of a project, a team and the company are deleted after 6 months. Save one again when it is still true.\n");
    expect(text).toContain("\n\n### The CEO's rules for the memory\nBe brief.\n\n### The CEO's rules for your own memory\nThese win over the rules above.\nOnly prices.");
    expect(rulesText(teamOf([human], { memoryRules: { months: 0 } }), own)).toContain("Those of a project, a team and the company are not deleted because of their age.");
    expect(systemPrompt(teamOf([human, own]), own, new Date(NOW))).toContain("- An entry marked kept stays as it is.");
  });
});

describe("the allow list", () => {
  it("keeps what is switched off apart from what is on", () => {
    const m = agent("nova", { connectorIds: ["c1"] });
    expect(cleanSwitchedOff({ connectorIds: ["c1", "c2", "c2"], skillIds: [] }, m)).toEqual({ connectorIds: ["c2"] });
    expect(cleanSwitchedOff({ connectorIds: ["c2"] }, { ...m, kind: "human" })).toBeUndefined();
    expect(cleanSwitchedOff({ builtinTools: ["planner", "board", "x"] }, { ...m, builtinTools: ["board"] })).toEqual({ builtinTools: ["planner"] });
    expect("switchedOff" in JSON.parse(serializeTeam(teamOf([human, m]))).members[1]).toBe(false);
  });

  it("puts, switches and takes off", () => {
    const m = agent("nova", { connectorIds: ["c1"], builtinTools: ["planner", "board"] });
    const off = { ...m, ...put(m, "builtinTools", "board", "off") };
    expect([off.builtinTools, off.switchedOff, allowed(off, "builtinTools"), placeOf(off, "builtinTools", "board")]).toEqual([["planner"], { builtinTools: ["board"] }, ["planner", "board"], "off"]);
    const on = { ...off, ...put(off, "builtinTools", "board", "on") };
    expect([on.builtinTools, on.switchedOff]).toEqual([["planner", "board"], undefined]);
    expect(placeOf({ ...off, ...put(off, "builtinTools", "board", "gone") }, "builtinTools", "board")).toBe("gone");
  });

  it("an agent's account stays while its connector is switched off, and goes when it is taken off", () => {
    const c1 = { ...newConnector(), id: "c1", name: "Gmail", url: "https://gmailmcp.googleapis.com/mcp/v1" };
    const m = agent("nova", { connectorIds: ["c1"], accounts: { c1: "sales@kopi.example" } });
    const team = teamOf([human, m], { connectors: [c1] });
    const off = does(team, { type: "member.save", member: { ...m, ...put(m, "connectorIds", "c1", "off") } });
    const nova = off.members[1];
    expect([nova.connectorIds, nova.switchedOff, nova.accounts, accountsText(nova, off.connectors)]).toEqual([[], { connectorIds: ["c1"] }, { c1: "sales@kopi.example" }, ""]);
    expect(parseTeam(serializeTeam(off))).toEqual(off);
    expect(does(off, { type: "member.save", member: { ...nova, ...put(nova, "connectorIds", "c1", "gone") } }).members[1].accounts).toBeUndefined();
    const gone = does(off, { type: "connector.delete", id: "c1" }).members[1];
    expect([gone.switchedOff, gone.accounts]).toEqual([undefined, undefined]);
  });

  it("an agent is not offered what is switched off, and a deleted skill leaves the list", async () => {
    const s1 = { ...newSkill(), id: "s1", name: "House style", instructions: "Write plainly." };
    const nova = agent("nova", { builtinTools: ["planner"], switchedOff: { builtinTools: ["board"], skillIds: ["s1"] } });
    const team = readTeam(teamOf([human, nova], { skills: [s1] }));
    const stub = await serve(() => ({ json: say("Done.") }));
    cleanUp.push(() => stub.close());
    await new Engine(fakeHost(team, stub.url)).start("nova", "Go", "task").done;
    const names = stub.seen[0].body.tools.map((t: any) => t.function.name);
    expect([names.includes("planner_list"), names.includes("board_list")]).toEqual([true, false]);
    expect(stub.seen[0].body.messages[0].content).not.toContain("House style");
    expect(does(team, { type: "skill.delete", id: "s1" }).members[1].switchedOff).toEqual({ builtinTools: ["board"] });
  });

  it("a learned skill can be switched off, and one learned while the editor was open stays", () => {
    const learnt = { ...newSkill(), id: "s1", name: "Weekly report", learnedBy: "nova" };
    const before = agent("nova"), team = teamOf([human, { ...before, skillIds: ["s1"] }], { skills: [learnt] });
    expect(does(team, { type: "member.save", member: before }).members[1].skillIds).toEqual(["s1"]);
    const off = does(team, { type: "member.save", member: { ...before, switchedOff: { skillIds: ["s1"] } } });
    expect([off.members[1].skillIds, off.members[1].switchedOff, allLearnedSkills(off, off.members[1]).map((s) => s.id)]).toEqual([[], { skillIds: ["s1"] }, ["s1"]]);
  });
});
