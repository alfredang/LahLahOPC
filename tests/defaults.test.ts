// Spec sections 69 and 70: the company's default tools and skills, the switch for an AI account's connectors, and badges.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { WorkforceStore } from "../electron/workforceStore";
import { accountUrl, claudeAccount, doorFor, type Accounts } from "../shared/workforce/accounts";
import { placeOf } from "../shared/workforce/allowList";
import {
  FIRST_DEFAULTS, applyDefaults, leftOutQuietly, badgeNumber, badgeText, firstDefaults, giveBadges, hasDefaults, isDefault, readDefaults, resignedLine, setDefault, settleTeam,
} from "../shared/workforce/defaults";
import { GALLERY } from "../shared/workforce/gallery";
import { applyOp } from "../shared/workforce/ops";
import { emptyTeam, isNewTeam, newConnector, newMember, newSkill, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Member, Team } from "../shared/workforce/types";
import { Engine } from "../shared/workforce/engine";
import { fakeHost, say, serve, trio } from "./stub";

const NOW = "2027-01-01T04:00:00.000Z";
const bare = (name: string, patch: Partial<Member> = {}) => newMember("agent", { name, builtinTools: [], connectorIds: [], skillIds: [], ...patch });
const c1 = { ...newConnector(), id: "c1", name: "One", url: "https://one.example.com/mcp" };
const c2 = { ...newConnector(), id: "c2", name: "Two", url: "https://two.example.com/mcp" };
const s1 = { ...newSkill(), id: "s1", name: "Reports", description: "Writes a report", instructions: "Write it." };
const roundTrip = (team: unknown) => JSON.parse(serializeTeam(readTeam(JSON.parse(JSON.stringify(team)))));
const file = (patch: object) => ({ ...JSON.parse(serializeTeam(emptyTeam())), ...patch });

describe("spec section 69: the defaults in the team file", () => {
  it("a file without defaults has had no first set-up; an empty object has, and is written back", () => {
    expect(hasDefaults(readTeam(file({})))).toBe(false);
    expect("defaults" in roundTrip(file({}))).toBe(false);
    expect(hasDefaults(readTeam(file({ defaults: {} })))).toBe(true);
    expect(roundTrip(file({ defaults: {} })).defaults).toEqual({});
    expect(readDefaults("yes")).toBeUndefined();
    expect(readDefaults([])).toBeUndefined();
  });
  it("keeps each default once, and only what the company has", () => {
    expect(roundTrip(file({ connectors: [c1], defaults: { connectorIds: ["c1", "c1", "gone"], skillIds: [] } })).defaults).toEqual({ connectorIds: ["c1"] });
    // A deleted connector or skill leaves the defaults.
    const team = readTeam(file({ connectors: [c1], skills: [s1], defaults: { connectorIds: ["c1"], skillIds: ["s1"], builtinTools: ["planner", "shell"] } }));
    expect(team.defaults).toEqual({ connectorIds: ["c1"], skillIds: ["s1"], builtinTools: ["planner"] });
    const gone = applyOp(team, { type: "connector.delete", id: "c1" });
    expect(gone.ok && roundTrip(gone.team).defaults).toEqual({ skillIds: ["s1"], builtinTools: ["planner"] });
  });
});

describe("spec section 69: every agent has the defaults", () => {
  const nothing = bare("Nothing"), off = bare("Off", { switchedOff: { connectorIds: ["c1"] } }), has = bare("Has", { skillIds: ["s1"] });
  const person = newMember("human", { name: "Sam" });
  const team: Team = { ...emptyTeam(), connectors: [c1, c2], skills: [s1], members: [person, nothing, off, has], defaults: { connectorIds: ["c1"], builtinTools: ["planner"], skillIds: ["s1"] } };
  const of = (t: Team, m: Member) => t.members.find((x) => x.id === m.id)!;
  const lists = (m: Member) => ({ connectorIds: m.connectorIds, builtinTools: m.builtinTools, skillIds: m.skillIds, switchedOff: m.switchedOff });

  it("puts each default on the list, switched on, unless the agent has it or switched it off", () => {
    const after = applyDefaults(team, NOW);
    expect(lists(of(after, nothing))).toEqual({ connectorIds: ["c1"], builtinTools: ["planner"], skillIds: ["s1"], switchedOff: undefined });
    expect(of(after, nothing).updatedAt).toBe(NOW);
    expect(lists(of(after, off))).toEqual({ connectorIds: [], builtinTools: ["planner"], skillIds: ["s1"], switchedOff: { connectorIds: ["c1"] } });
    expect(of(after, has).skillIds).toEqual(["s1"]);
    expect(lists(of(after, has))).toMatchObject({ connectorIds: ["c1"], builtinTools: ["planner"] });
    // A person gets nothing.
    expect(of(after, person)).toBe(person);
    // Applying twice changes nothing more.
    expect(applyDefaults(after, "2027-02-02T00:00:00.000Z")).toBe(after);
  });
  it("a new default reaches every agent that has not switched it off; taking one off changes no agent", () => {
    const start = applyDefaults({ ...team, members: [person, nothing, off, bare("NoTwo", { switchedOff: { connectorIds: ["c2"] } })] }, NOW);
    const more = setDefault(start, "connectorIds", "c2", true, NOW);
    expect(more.defaults?.connectorIds).toEqual(["c1", "c2"]);
    expect(more.members.filter((m) => m.kind === "agent").map((m) => placeOf(m, "connectorIds", "c2"))).toEqual(["on", "on", "off"]);
    expect(more.members[0]).toBe(person);
    const less = setDefault(more, "connectorIds", "c1", false, NOW);
    expect(less.defaults?.connectorIds).toEqual(["c2"]);
    expect(less.members).toEqual(more.members);
    expect(placeOf(of(less, nothing), "connectorIds", "c1")).toBe("on");
    expect(isDefault(less, "connectorIds", "c1")).toBe(false);
    // The last one off leaves the company with its set-up done and no defaults.
    const none = setDefault(setDefault(setDefault(less, "connectorIds", "c2", false, NOW), "builtinTools", "planner", false, NOW), "skillIds", "s1", false, NOW);
    expect(none.defaults).toEqual({});
    expect(roundTrip(none).defaults).toEqual({});
  });
  it("is an edit of the team file", () => {
    const done = applyOp(team, { type: "defaults.set", list: "connectorIds", id: "c2", on: true });
    expect(done.ok && done.team.defaults?.connectorIds).toEqual(["c1", "c2"]);
    expect(applyOp(team, { type: "defaults.set", list: "connectorIds", id: "nope", on: true })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "defaults.set", list: "builtinTools", id: "board", on: true })).toMatchObject({ ok: true });
  });
});

describe("spec section 69: the first set-up of LahLah OPC", () => {
  const ids = () => { let n = 0; return () => `new-${++n}`; };
  it("gives a company without defaults Gmail, Google Calendar and Firecrawl, added without a sign-in, once", () => {
    expect(FIRST_DEFAULTS).toEqual(["Gmail", "Google Calendar", "Firecrawl"]);
    const agent = bare("Atlas");
    const after = firstDefaults({ ...emptyTeam(), members: [agent] }, ids(), NOW);
    expect(after.connectors.map((c) => [c.name, c.url, c.enabled])).toEqual(FIRST_DEFAULTS.map((name) => [name, GALLERY.find((g) => g.name === name)!.url, true]));
    expect(after.defaults).toEqual({ connectorIds: ["new-1", "new-2", "new-3"] });
    expect(after.members[0].connectorIds).toEqual(["new-1", "new-2", "new-3"]);
    expect(firstDefaults(after, ids(), NOW)).toBe(after);
    // One that is there already is used, not added again.
    const gmail = { ...newConnector(), id: "mine", name: "Work mail", url: GALLERY.find((g) => g.name === "Gmail")!.url };
    const kept = firstDefaults({ ...emptyTeam(), connectors: [gmail] }, ids(), NOW);
    expect(kept.connectors.map((c) => c.id)).toEqual(["mine", "new-1", "new-2"]);
    expect(kept.defaults).toEqual({ connectorIds: ["mine", "new-1", "new-2"] });
    // A company that took its defaults off is not set up again.
    const emptied = { ...emptyTeam(), defaults: {} };
    expect(firstDefaults(emptied, ids(), NOW)).toBe(emptied);
  });
  it("leaves a new company a new company", () => {
    const after = firstDefaults(emptyTeam(), ids(), NOW);
    expect(isNewTeam(emptyTeam())).toBe(true);
    expect(isNewTeam(after)).toBe(true);
    expect(isNewTeam({ ...after, connectors: [...after.connectors, c1] })).toBe(false);
  });
  it("is done by the desktop app when the team file is opened, and stays done", () => {
    const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(`enc:${s}`), decrypt: (b: Buffer) => b.toString().slice(4) };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-defaults-"));
    try {
      const store = new WorkforceStore(dir, cipher, true);
      store.load();
      store.setTeam({ ...store.team, members: [...store.team.members, bare("Atlas"), bare("Nova")] });
      expect(store.team.connectors.map((c) => c.name)).toEqual(FIRST_DEFAULTS);
      const agents = store.team.members.filter((m) => m.kind === "agent");
      expect(agents.map((m) => m.badge)).toEqual(["A0001", "A0002"]);
      expect(agents.every((m) => m.connectorIds.length === 3)).toBe(true);
      // Taking one off the defaults, and the connector away, is not undone by the next save or the next start.
      const firecrawl = store.team.connectors[2].id;
      const less = applyOp(store.team, { type: "connector.delete", id: firecrawl });
      if (!less.ok) throw new Error(less.error);
      store.setTeam(less.team);
      expect(store.team.defaults?.connectorIds).toHaveLength(2);
      const again = new WorkforceStore(dir, cipher, true);
      again.load();
      expect(again.team.connectors).toHaveLength(2);
      expect(again.team.members.some((m) => m.connectorIds.includes(firecrawl))).toBe(false);
      expect(parseTeam(fs.readFileSync(path.join(dir, "workforce.json"), "utf8")).lastBadge).toBe(2);
      // Without the switch (tests, and a host that is not the desktop app) a company gets no first set-up.
      const plain = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-defaults-"));
      const other = new WorkforceStore(plain, cipher);
      other.load();
      expect(other.team.connectors).toEqual([]);
      expect(other.team.defaults).toBeUndefined();
      fs.rmSync(plain, { recursive: true, force: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("spec section 69: an agent that leaves its AI account's connectors alone", () => {
  const written = (patch: object) => roundTrip(file({ members: [JSON.parse(JSON.stringify({ ...bare("Atlas"), ...patch }))] })).members.find((m: Member) => m.name === "Atlas");
  it("is written only when the switch is off", () => {
    expect(written({ accountConnectorsOff: true }).accountConnectorsOff).toBe(true);
    expect("accountConnectorsOff" in written({ accountConnectorsOff: false })).toBe(false);
    expect("accountConnectorsOff" in written({ accountConnectorsOff: "yes" })).toBe(false);
    expect("accountConnectorsOff" in written({})).toBe(false);
    // A person has no such switch.
    const person = roundTrip(file({ members: [JSON.parse(JSON.stringify({ ...newMember("human", { name: "Sam" }), accountConnectorsOff: true }))] })).members.find((m: Member) => m.name === "Sam");
    expect("accountConnectorsOff" in person).toBe(false);
  });
  it("is treated as an agent with an API key when the way to a connector is chosen", () => {
    const accounts: Accounts = { "claude-code": claudeAccount("claude.ai Gmail: https://gmail.mcp.claude.com/mcp - ✓ Connected\n") };
    const g = GALLERY.find((x) => x.id === "gmail")!, gmail = { name: g.name, url: g.url };
    const way = (m: Pick<Member, "accountConnectorsOff">) => (m.accountConnectorsOff === true ? null : "claude-code" as const);
    // Gmail not connected in the app, the agent on Claude whose account has Gmail.
    expect(doorFor(gmail, way({}), false, accounts)).toMatchObject({ door: "account", item: { name: "Gmail" } });
    expect(doorFor(gmail, way({ accountConnectorsOff: true }), false, accounts)).toEqual({ door: "own" });
    // A connector that only an account has is not available to it.
    const m365 = { name: "Microsoft 365", url: accountUrl("Microsoft 365") };
    expect(doorFor(m365, way({ accountConnectorsOff: true }), false, accounts)).toEqual({ door: "none" });
  });
});

describe("spec section 70: an agent's badge ID", () => {
  const agents = (t: Team) => t.members.filter((m) => m.kind === "agent");
  const badges = (t: Team) => t.members.map((m) => m.badge);
  it("reads a badge as A and its number, four digits or more", () => {
    expect([1, 123, 9999, 10000].map(badgeText)).toEqual(["A0001", "A0123", "A9999", "A10000"]);
    expect(["A0001", "A0123", "A10000"].map(badgeNumber)).toEqual([1, 123, 10000]);
    expect(["B7", "A12", "A0000", "A010000", "a0001", "A00x1", "", 7, undefined].map(badgeNumber)).toEqual(Array(9).fill(null));
  });
  it("gives three agents A0001 to A0003 in the order of the file, and a person none", () => {
    const team = giveBadges({ ...emptyTeam(), members: [bare("One"), newMember("human", { name: "Sam" }), bare("Two"), bare("Three")] }, NOW);
    expect(badges(team)).toEqual(["A0001", undefined, "A0002", "A0003"]);
    expect(team.lastBadge).toBe(3);
    expect(agents(team).every((m) => m.updatedAt === NOW)).toBe(true);
    expect(giveBadges(team, "2027-03-03T00:00:00.000Z")).toBe(team);
    // The file keeps them; lastBadge is left out while it is 0.
    expect(roundTrip(team).members.map((m: Member) => m.badge)).toEqual(["A0001", undefined, "A0002", "A0003"]);
    expect(roundTrip(team).lastBadge).toBe(3);
    expect("lastBadge" in roundTrip(emptyTeam())).toBe(false);
    expect("lastBadge" in giveBadges(emptyTeam(), NOW)).toBe(false);
  });
  it("never gives the number of an agent that resigned to another", () => {
    const start = giveBadges({ ...emptyTeam(), members: [bare("One"), bare("Mia", { role: "Marketing" }), bare("Three")] }, NOW);
    const mia = start.members[1];
    const gone = applyOp(start, { type: "member.delete", id: mia.id });
    expect(gone.ok).toBe(true);
    if (!gone.ok) return;
    expect(gone.team.resigned).toMatchObject([{ badge: "A0002", name: "Mia", role: "Marketing" }]);
    const next = giveBadges({ ...gone.team, members: [...gone.team.members, bare("New")] }, NOW);
    expect(agents(next).map((m) => m.badge)).toEqual(["A0001", "A0003", "A0004"]);
    expect(next.lastBadge).toBe(4);
    expect(roundTrip(next).resigned).toMatchObject([{ badge: "A0002", name: "Mia", role: "Marketing" }]);
    // A removed person is not listed, and an agent without a role is listed without one.
    const sam = newMember("human", { name: "Sam" });
    const person = applyOp({ ...next, members: [...next.members, sam] }, { type: "member.delete", id: sam.id });
    expect(person.ok && person.team.resigned).toHaveLength(1);
    const plain = applyOp(next, { type: "member.delete", id: agents(next)[2].id });
    expect(plain.ok && plain.team.resigned?.[1]).toMatchObject({ badge: "A0004", name: "New" });
    expect(plain.ok && "role" in plain.team.resigned![1]).toBe(false);
    expect("resigned" in roundTrip(start)).toBe(false);
  });
  it("takes a second, or an invalid, badge off and gives a new one", () => {
    const twice = giveBadges({ ...emptyTeam(), members: [bare("One", { badge: "A0002" }), bare("Two", { badge: "A0002" })] }, NOW);
    expect(badges(twice)).toEqual(["A0002", "A0003"]);
    const wrong = giveBadges({ ...emptyTeam(), members: [bare("One", { badge: "B7" }), bare("Two", { badge: "A12" })] }, NOW);
    expect(badges(wrong)).toEqual(["A0001", "A0002"]);
    const person = giveBadges({ ...emptyTeam(), members: [{ ...newMember("human", { name: "Sam" }), badge: "A0005" }, bare("One")] }, NOW);
    expect(badges(person)).toEqual([undefined, "A0001"]);
  });
  it("raises lastBadge to the highest number in the file, the resigned ones too", () => {
    const high = giveBadges({ ...emptyTeam(), lastBadge: 2, members: [bare("Nine", { badge: "A0009" }), bare("Next")] }, NOW);
    expect(high.lastBadge).toBe(10);
    expect(badges(high)).toEqual(["A0009", "A0010"]);
    const only = giveBadges({ ...emptyTeam(), lastBadge: 2, members: [bare("Nine", { badge: "A0009" })] }, NOW);
    expect(only.lastBadge).toBe(9);
    const resigned = giveBadges({ ...emptyTeam(), lastBadge: 2, resigned: [{ badge: "A0007", name: "Old", at: NOW }], members: [bare("Next")] }, NOW);
    expect(badges(resigned)).toEqual(["A0008"]);
    const big = giveBadges({ ...emptyTeam(), lastBadge: 9999, members: [bare("Big")] }, NOW);
    expect(badges(big)).toEqual(["A10000"]);
  });
  it("keeps the newest 500 resigned agents, and the editor cannot change a badge", () => {
    const many = Array.from({ length: 503 }, (_, i) => ({ badge: badgeText(i + 1), name: `Agent ${i + 1}`, at: NOW }));
    const read = readTeam(file({ resigned: many }));
    expect(read.resigned).toHaveLength(500);
    expect(read.resigned![0].badge).toBe("A0004");
    expect(read.resigned!.at(-1)!.badge).toBe("A0503");
    const team = giveBadges({ ...emptyTeam(), members: [bare("One")] }, NOW);
    const saved = applyOp(team, { type: "member.save", member: { ...team.members[0], name: "Uno", badge: "A0777" } });
    expect(saved.ok && agents(saved.team)[0]).toMatchObject({ name: "Uno", badge: "A0001" });
  });
  it("writes the line of a resigned agent", () => {
    const at = new Date(2027, 0, 1, 12).toISOString();
    expect(resignedLine({ badge: "A0003", name: "Mia", role: "Marketing", at })).toBe("A0003 · Mia, Marketing · resigned 1 Jan 2027");
    expect(resignedLine({ badge: "A0003", name: "Mia", at })).toBe("A0003 · Mia · resigned 1 Jan 2027");
  });
  it("settles a team file: the defaults first, then the badges", () => {
    const team = settleTeam({ ...emptyTeam(), connectors: [c1], defaults: { connectorIds: ["c1"] }, members: [bare("One")] }, NOW);
    expect(team.members[0]).toMatchObject({ connectorIds: ["c1"], badge: "A0001" });
    expect(settleTeam(team, NOW)).toBe(team);
  });
});

describe("spec section 69: a default connector nobody connected is left out of a run quietly", () => {
  it("decides it from the default, the owner's own connection and the way of section 52", () => {
    expect(leftOutQuietly(true, false, "own")).toBe(true);
    expect(leftOutQuietly(true, false, "none")).toBe(true);
    expect(leftOutQuietly(true, false, "account")).toBe(false);
    expect(leftOutQuietly(true, true, "own")).toBe(false);
    expect(leftOutQuietly(false, false, "own")).toBe(false);
  });
  it("a run has no step about it and asks nothing of its address; one added by hand keeps its note", async () => {
    const asked: string[] = [];
    const model = await serve(() => ({ json: say("Done.") }));
    try {
      const { team, atlas } = trio();
      const connectors = ["gmail", "calendar"].map((id) => { const g = GALLERY.find((x) => x.id === id)!; return { ...newConnector(), id, name: g.name, url: g.url }; });
      const run = (defaults: Team["defaults"]) => {
        const members = team.members.map((m) => (m.id === atlas.id ? { ...m, connectorIds: ["gmail", "calendar"] } : m));
        const host = fakeHost({ ...team, connectors, members, defaults }, model.url, { ownConnected: () => false, fetch: (input, init) => {
          const url = String(input instanceof Request ? input.url : input);
          if (url.startsWith(model.url)) return fetch(input, init);
          asked.push(url);
          throw new Error("no network in a test");
        } });
        return new Engine(host).start(atlas.id, "Say done", "task").done;
      };
      const quiet = await run({ connectorIds: ["gmail", "calendar"] });
      expect(quiet.status).toBe("succeeded");
      expect(quiet.steps.filter((s) => /Connector/.test(s.title))).toEqual([]);
      const byHand = await run({ connectorIds: ["calendar"] });
      expect(byHand.steps.filter((s) => /Connector/.test(s.title)).map((s) => s.title)).toEqual(['Connector "Gmail" needs a sign-in']);
      expect(asked).toEqual([]);
    } finally {
      await model.close();
    }
  });
});
