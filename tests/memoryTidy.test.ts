// Spec sections 66 and 67: what an agent learnt by itself, the daily tidy of the memories, and the look back after a
// task that failed. Pure logic, and the engine and the store against the local fake provider. No real API, no real key.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceStore } from "../electron/workforceStore";
import { Engine, STOPPED } from "../shared/workforce/engine";
import { executionLog } from "../shared/workforce/log";
import { deservesReview, reviewText } from "../shared/workforce/memory";
import { cleanRules } from "../shared/workforce/memoryRules";
import { MEMORY_FULL, TIDY_LOG_MAX, applyTidy, keepTidyLog, learntLine, putBack, readTidy, tidyCounts, tidyDue, tidyMessage, tidyNumbered, tidyOn, tidyTargets, type TidyRecord } from "../shared/workforce/memoryTidy";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { REMEMBER_HINT } from "../shared/workforce/prompt";
import { AGENT_GROUPS } from "../shared/workforce/style";
import { emptyTeam, newMember, newSkill, parseTeam, serializeTeam } from "../shared/workforce/team";
import { updateEntries } from "../shared/workforce/update";
import { MEMORY_MAX_NOTES, isTidy, type Member, type MemoryNote, type Run, type Team } from "../shared/workforce/types";
import { fakeHost, say, serve, toolCall, toolMessages, type Stub } from "./stub";

const note = (text: string, at: string, more: Partial<MemoryNote> = {}): MemoryNote => ({ at: `${at}T00:00:00.000Z`, text, ...more });
const human = newMember("human", { id: "ceo", name: "Sam", role: "Owner", builtinTools: [] });
const agent = (id: string, patch: Partial<Member> = {}) => newMember("agent", { id, name: id[0].toUpperCase() + id.slice(1), managerId: "ceo", model: { provider: "openai", model: "stub", effort: "" }, ...patch });
const teamOf = (members: Member[], patch: Partial<Team> = {}): Team => ({ ...emptyTeam(), members, ...patch });
const facts = (n: number, at = "2026-11-01") => Array.from({ length: n }, (_, i) => note(`Fact ${i + 1}`, at));
const rules = (n: number) => Array.from({ length: n }, (_, i) => note(`Rule ${i + 1}`, "2026-10-01", { kind: "instruction" }));
/** An instruction, then five entries that may go. */
const FIVE: MemoryNote[] = [
  note("Keep reports to one page", "2026-12-01", { kind: "instruction" }),
  note("The office moves in December", "2026-11-02"),
  note("Short emails", "2026-12-20", { section: "preference" }),
  note("Emails are short", "2026-12-22", { section: "preference" }),
  note("Invoices go out on Fridays", "2026-12-23"),
  note("Call the printer back", "2026-12-24", { section: "commitment" }),
];
const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });

describe("spec section 66: an agent's page in six groups", () => {
  it("has the six groups in order", () => {
    expect(AGENT_GROUPS.map(([, title]) => title)).toEqual(["Profile", "AI Model", "Memory", "Tools & Skills", "Channels", "Routines"]);
  });

  it("says what the agent learnt by itself", () => {
    const mia = agent("mia", { memory: [note("a", "2026-12-01", { by: "Mia" }), note("b", "2026-12-02", { by: "Mia" }), note("c", "2026-12-03")] });
    const team = teamOf([human, mia], { skills: [{ ...newSkill(), name: "Quotes", learnedBy: "mia" }, { ...newSkill(), name: "Other" }] });
    expect(learntLine(team, mia)).toBe("Learnt by itself: 2 entries and 1 skill.");
    expect(learntLine(teamOf([human]), { ...mia, memory: [note("a", "2026-12-01", { by: "Mia" })] })).toBe("Learnt by itself: 1 entry and 0 skills.");
    expect(learntLine(teamOf([human]), { ...mia, memory: [note("c", "2026-12-03")] })).toBe("Nothing learnt by itself yet.");
  });
});

describe("spec section 67: only what matters is saved", () => {
  it("has the line after the one on a fact worth knowing later", () => {
    const lines = REMEMBER_HINT.split("\n"), i = lines.findIndex((l) => l.startsWith("- Save a fact worth knowing later"));
    expect(i).toBeGreaterThan(-1);
    expect(lines[i + 1]).toBe("- Save only what will matter in a later task: a decision, a lasting fact, a preference, a promise, a lesson learnt. Not what the task itself says, not a passing detail, not what your memory already says.");
  });
});

describe("spec section 67: the switch and when the tidy is due", () => {
  it("is off only with tidy: false, which is written back", () => {
    expect(cleanRules({ tidy: false })).toEqual({ tidy: false });
    expect(cleanRules({ tidy: true })).toBeUndefined();
    expect(cleanRules({ tidy: "no" })).toBeUndefined();
    expect(cleanRules({ months: 6, tidy: false })).toEqual({ months: 6, tidy: false });
    const file = (memoryRules: unknown) => JSON.stringify({ ...JSON.parse(serializeTeam(teamOf([human]))), memoryRules });
    const off = parseTeam(file({ tidy: false }));
    expect(tidyOn(off)).toBe(false);
    expect(JSON.parse(serializeTeam(off)).memoryRules).toEqual({ tidy: false });
    for (const tidy of [true, "no"]) {
      const on = parseTeam(file({ tidy }));
      expect(tidyOn(on)).toBe(true);
      expect(JSON.parse(serializeTeam(on)).memoryRules).toBeUndefined();
    }
    expect(tidyOn(emptyTeam())).toBe(true);
  });

  it("the CEO switches it with memory.rules, and the other rules stay", () => {
    const does = (team: Team, op: TeamOp) => { const r = applyOp(team, op); if (!r.ok) throw new Error(r.error); return r.team; };
    const off = does(teamOf([human], { memoryRules: { months: 3 } }), { type: "memory.rules", id: null, tidy: false });
    expect(off.memoryRules).toEqual({ months: 3, tidy: false });
    expect(does(off, { type: "memory.rules", id: null, tidy: true }).memoryRules).toEqual({ months: 3 });
  });

  it("keeps memoryTidiedAt at the top of the team file, and leaves out one that says nothing", () => {
    const file = (memoryTidiedAt: unknown) => JSON.stringify({ ...JSON.parse(serializeTeam(teamOf([human]))), memoryTidiedAt });
    expect(JSON.parse(serializeTeam(parseTeam(file("2027-01-01T04:05:00.000Z")))).memoryTidiedAt).toBe("2027-01-01T04:05:00.000Z");
    for (const bad of ["soon", 5, null]) expect("memoryTidiedAt" in JSON.parse(serializeTeam(parseTeam(file(bad))))).toBe(false);
    expect("memoryTidiedAt" in JSON.parse(serializeTeam(teamOf([human])))).toBe(false);
  });

  it("is due when there was none, or the last one started before the last 04:00, local time", () => {
    const local = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min);
    expect(tidyDue(local(2026, 12, 31, 20, 10).toISOString(), local(2027, 1, 1, 3, 59))).toBe(false);
    expect(tidyDue(local(2026, 12, 31, 20, 10).toISOString(), local(2027, 1, 1, 4, 0))).toBe(true);
    expect(tidyDue(local(2027, 1, 1, 4, 5).toISOString(), local(2027, 1, 1, 23, 0))).toBe(false);
    expect(tidyDue(undefined, local(2027, 1, 1, 12))).toBe(true);
    expect(tidyDue(null, local(2027, 1, 1, 2))).toBe(true);
  });
});

describe("spec section 67: which memories are read, and by whom", () => {
  const last = "2026-12-01T04:00:00.000Z";
  it("reads one with 8 entries or more that may go, one of them saved after the tidy before", () => {
    const of = (memory: MemoryNote[], since?: string | null) => tidyTargets(teamOf([human, agent("nova", { memory })]), since).map((t) => t.level);
    expect(of([...facts(7), ...rules(5)])).toEqual([]);
    expect(of(facts(8), last)).toEqual([]);
    expect(of([...facts(7), note("New", "2026-12-05")], last)).toEqual(["me"]);
    expect(of(facts(8))).toEqual(["me"]); // the first time all of them count
    expect(of([...facts(7), note("Kept", "2026-12-05", { keep: true })])).toEqual([]); // a kept entry may not go
  });

  it("goes in order: the company's, each open project's, each team's, each agent's own", () => {
    const lead = agent("atlas", { memory: facts(8) }), nova = agent("nova", { managerId: "atlas", memory: facts(8), department: "Sales" });
    const team = teamOf([{ ...human, memory: facts(8) }, lead, nova], {
      coordinatorId: "atlas",
      projects: [{ id: "p", name: "Launch", memory: facts(8) }, { id: "q", name: "Old", archived: true, memory: facts(8) }] as Team["projects"],
    });
    const targets = tidyTargets(team);
    expect(targets.map((t) => [t.level, t.label, t.readerId])).toEqual([
      ["everyone", "the company's memory, shared by every agent", "atlas"],
      ["project", "the memory of the project Launch", "atlas"],
      ["me", "your own memory", "atlas"],
      ["me", "your own memory", "nova"],
    ]);
    // An agent that is not Active does not read its own memory.
    const paused = tidyTargets({ ...team, members: team.members.map((m) => (m.id === "nova" ? { ...m, enabled: false } : m)) });
    expect(paused.map((t) => t.readerId)).toEqual(["atlas", "atlas", "atlas"]);
    // Without a coordinator the shared memories are left.
    expect(tidyTargets(teamOf([{ ...human, memory: facts(8) }])).length).toBe(0);
  });
});

describe("spec section 67: the message, the answer and applying it", () => {
  it("writes the message of the spec", () => {
    expect(tidyMessage("your own memory", FIVE.slice(0, 3), "2027-01-01")).toBe([
      "This is the daily tidy of a memory, not a task. Do no work and use no tools.",
      "",
      "The memory: your own memory",
      "Today is 2027-01-01.",
      "",
      "## Stays as it is",
      "- 2026-12-01, instruction: Keep reports to one page",
      "",
      "## May go",
      "1. 2026-11-02, fact: The office moves in December",
      "2. 2026-12-20, preference: Short emails",
      "",
      "## What to do",
      "A memory holds only what will matter in a later task. Decide for each numbered entry:",
      "- Remove it when it is out of date, was about one task only, says what another entry already says, or is too small to matter.",
      "- Merge entries that say the same thing, or parts of one thing, into one entry in plain words.",
      "- Leave everything else. When you are not sure, leave it.",
      "",
      "Answer with one JSON object and nothing else:",
      '{"remove": [{"n": 1, "why": "out of date"}], "merge": [{"n": [2, 5], "note": "The one entry that replaces them"}]}',
      "Both lists may be empty.",
    ].join("\n"));
    // Oldest first, whatever the order in the file.
    expect(tidyNumbered([FIVE[3], FIVE[0], FIVE[1]]).map((n) => n.text)).toEqual(["The office moves in December", "Emails are short"]);
    expect(tidyMessage("the memory of the team Sales", FIVE.slice(1), "2027-01-01")).toContain("## Stays as it is\nNothing.\n\n## May go\n1. ");
  });

  const tidy = (answer: string, memory = FIVE) => {
    const numbered = tidyNumbered(memory), plan = readTidy(answer, numbered.length);
    return plan ? applyTidy(memory, numbered, plan) : null;
  };
  const textsOf = (r: ReturnType<typeof tidy>) => r?.memory.map((n) => n.text);

  it("removes and merges, and a merge keeps the newer date", () => {
    const r = tidy('{"remove":[{"n":1,"why":"out of date"}],"merge":[{"n":[2,3],"note":" One  note "}]}')!;
    expect(textsOf(r)).toEqual(["Keep reports to one page", "One note", "Invoices go out on Fridays", "Call the printer back"]);
    expect(r.memory[1]).toEqual({ at: "2026-12-22T00:00:00.000Z", text: "One note", section: "preference" });
    expect([r.removed, r.merged]).toEqual([1, 1]);
    expect(r.went).toEqual([
      { note: FIVE[1], why: "out of date" },
      { note: FIVE[2], into: "One note" },
      { note: FIVE[3], into: "One note" },
    ]);
  });

  it("reads the JSON between the first { and the last }, and skips what is no number of the list", () => {
    expect(textsOf(tidy('Sure. {"remove":[1,9,1.5,"2"],"merge":[]} Done.'))).toEqual(FIVE.filter((_, i) => i !== 1).map((n) => n.text));
    const r = tidy('{"remove":[1],"merge":[{"n":[1,2],"note":"x"}]}')!;
    expect([textsOf(r), r.removed, r.merged]).toEqual([FIVE.filter((_, i) => i !== 1).map((n) => n.text), 1, 0]);
  });

  it("changes nothing when more than half would go, or the answer cannot be read", () => {
    expect(readTidy('{"remove":[1,2,3]}', 5)).toBeNull();
    expect(readTidy("not json", 5)).toBeNull();
    expect(readTidy('{"remove":[1,2]}', 5)).not.toBeNull();
    const none = tidy('{"merge":[{"n":[4,5],"note":"  "}]}')!;
    expect([none.memory, none.went, tidyCounts(none.removed, none.merged)]).toEqual([FIVE, [], "nothing to take out"]);
    expect(readTidy(`{"remove":[{"n":1,"why":"${"y".repeat(300)}"}]}`, 5)!.remove[0].why).toHaveLength(200);
  });

  it("a merge keeps the part, by and keep of its lowest number, and loses why", () => {
    const memory = [note("The printer is slow", "2026-11-02", { why: "Seen twice", by: "Mia" }), note("Printer: slow", "2026-12-20", { section: "preference" }), ...facts(2, "2026-12-25")];
    const r = tidy('{"merge":[{"n":[1,2],"note":"The printer is slow, so print early"}]}', memory)!;
    expect(r.memory[0]).toEqual({ at: "2026-12-20T00:00:00.000Z", text: "The printer is slow, so print early", by: "Mia" });
    expect(r.memory).toHaveLength(3);
  });

  it("leaves an entry that changed or went since the message was written", () => {
    const numbered = tidyNumbered(FIVE), plan = readTidy('{"remove":[1],"merge":[{"n":[2,3],"note":"One note"}]}', 5)!;
    const now = FIVE.filter((n) => n.text !== "The office moves in December").map((n) => (n.text === "Emails are short" ? { ...n, text: "Emails are short and kind" } : n));
    const r = applyTidy(now, numbered, plan);
    expect([r.memory, r.went, r.removed, r.merged]).toEqual([now, [], 0, 0]);
  });

  it("counts what went", () => {
    expect([tidyCounts(3, 1), tidyCounts(1, 0), tidyCounts(0, 2), tidyCounts(0, 0)]).toEqual(["3 removed, 1 merged", "1 removed", "2 merged", "nothing to take out"]);
  });
});

describe("spec section 67: what went is kept for 30 days, and put back", () => {
  const record = (at: string, went: TidyRecord["went"] = []): TidyRecord => ({ at, pass: at, level: "me", keeper: "nova", name: "Nova", removed: went.length, merged: 0, went });

  it("puts an entry back with its own date, at the place its date gives, and once only", () => {
    const gone = FIVE[2], rest = FIVE.filter((n) => n !== gone);
    const back = putBack(rest, gone) as MemoryNote[];
    expect(back).toEqual(FIVE);
    expect(putBack(back, gone)).toEqual(FIVE);
    expect(putBack(back, { ...gone, text: "  short EMAILS " })).toEqual(FIVE);
    expect(putBack(facts(MEMORY_MAX_NOTES), gone)).toBe("full");
  });

  it("the CEO puts one back with memory.putBack", () => {
    const team = teamOf([human, agent("nova", { memory: FIVE.filter((n) => n !== FIVE[2]) })]);
    const r = applyOp(team, { type: "memory.putBack", id: "nova", note: FIVE[2] });
    expect(r.ok && r.team.members[1].memory).toEqual(FIVE);
    const twice = r.ok ? applyOp(r.team, { type: "memory.putBack", id: "nova", note: FIVE[2] }) : r;
    expect(twice.ok && twice.team.members[1].memory).toEqual(FIVE);
    const full = applyOp(teamOf([human, agent("nova", { memory: facts(MEMORY_MAX_NOTES) })]), { type: "memory.putBack", id: "nova", note: FIVE[2] });
    expect(full.ok ? "" : full.error).toBe(MEMORY_FULL);
    expect(MEMORY_FULL).toBe("This memory is full.");
  });

  it("keeps 30 days and the newest 200 tidies, on the device and not in the team file", () => {
    const now = Date.parse("2027-01-31T00:00:00Z");
    expect(keepTidyLog([record("2026-12-31T23:59:59Z"), record("2027-01-01T00:00:01Z"), record("2027-01-30T00:00:00Z")], now).map((r) => r.at)).toEqual(["2027-01-01T00:00:01Z", "2027-01-30T00:00:00Z"]);
    const many = Array.from({ length: TIDY_LOG_MAX + 5 }, (_, i) => record(new Date(now - (TIDY_LOG_MAX + 5 - i) * 1000).toISOString()));
    const kept = keepTidyLog(many, now);
    expect([kept.length, kept[0].at, kept.at(-1)!.at]).toEqual([200, many[5].at, many.at(-1)!.at]);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-tidy-"));
    const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(`enc:${s}`), decrypt: (b: Buffer) => b.toString().slice(4) };
    const store = new WorkforceStore(dir, cipher);
    store.load();
    store.addTidy(record(new Date().toISOString(), [{ note: FIVE[1], why: "out of date" }]));
    const again = new WorkforceStore(dir, cipher);
    again.load();
    expect(again.tidyLog).toHaveLength(1);
    expect(again.tidyLog[0].went[0]).toEqual({ note: FIVE[1], why: "out of date" });
    expect(again.exportText()).not.toContain("The office moves in December");
    fs.rmSync(dir, { recursive: true });
  });
});

describe("spec section 67: the run of a tidy", () => {
  it("has the origin tidy and no tools at all, and is not a task", async () => {
    const stub = await serve(() => ({ json: say('{"remove": [], "merge": []}') }));
    stubs.push(stub);
    const nova = agent("nova", { managerId: null, memory: facts(8) });
    const host = fakeHost(teamOf([human, { ...nova, managerId: "ceo" }], { coordinatorId: "nova" }), stub.url);
    const engine = new Engine(host);
    const run = await engine.tidy("nova", tidyMessage("your own memory", facts(8), "2027-01-01"));
    expect(run).toMatchObject({ origin: "tidy", status: "succeeded", parentRunId: null, output: '{"remove": [], "merge": []}' });
    expect(isTidy(run)).toBe(true);
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].body.tools ?? []).toEqual([]);
    expect(host.runs).toHaveLength(1); // no look back
    expect(executionLog(host.runs)).toEqual([]);
    expect(updateEntries(host.runs)).toEqual([]);
  });
});

describe("spec section 67: learning from what went wrong", () => {
  const run = (patch: Partial<Run> = {}): Run => ({ id: "r1", memberId: "m", origin: "task", input: "Send the report", output: "", status: "failed", error: "The mail server refused the message.", startedAt: "2026-12-24T02:00:00Z", endedAt: "2026-12-24T02:00:20Z", parentRunId: null, steps: [], ...patch } as Run);

  it("a failed run deserves a look back after 3 tool steps, and a stopped one never", () => {
    expect(deservesReview(run(), true, 3, 0)).toBe(true);
    expect(deservesReview(run(), true, 2, 0)).toBe(false);
    expect(deservesReview(run({ error: STOPPED }), true, 6, 0)).toBe(false);
  });

  it("the message has What went wrong and the one point", () => {
    const text = reviewText(run(), true, "Sam");
    expect(text).toContain("## What went wrong\nThe mail server refused the message.");
    expect(text).not.toContain("## Your answer");
    expect(text).toContain('## Now improve yourself\n1. What to do differently. If this shows a way to avoid the failure next time, save one lesson for yourself with remember, as a note: what to do, and when. If nothing would have helped, save nothing.\n2. Reply with one line on what you saved, or "Nothing to save."');
    expect(text.endsWith("Save only what this task shows. Do not save that a tool is broken, that a key or a sign-in is missing, or an error that may be gone tomorrow. Saving nothing is a good answer.")).toBe(true);
  });

  it("the engine looks back once after a task that failed with 3 tools", async () => {
    let n = 0;
    const stub = await serve((req) => {
      if (String(req.body?.messages?.at(-1)?.content ?? "").includes("## What went wrong") || req.body?.messages?.some((m: { content?: unknown }) => String(m.content ?? "").includes("## What went wrong"))) return { json: say("Nothing to save.") };
      n += 1;
      if (toolMessages(req).length < 3) return { json: toolCall("memory_read", { of: "me" }, { id: `c${n}` }) };
      return { status: 500, json: { error: { message: "The model broke." } } };
    });
    stubs.push(stub);
    const nova = agent("nova");
    const host = fakeHost(teamOf([human, nova], { coordinatorId: "nova" }), stub.url);
    const done = await new Engine(host).start("nova", "Send the report", "task").done;
    expect(done.status).toBe("failed");
    await new Promise((r) => setTimeout(r, 300));
    const reviews = host.runs.filter((r) => r.origin === "review");
    expect(reviews).toHaveLength(1);
    expect(reviews[0].input).toContain("## What went wrong");
  });
});
