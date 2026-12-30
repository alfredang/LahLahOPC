// Spec section 29: agent onboarding, and an agent that is Active or Stopped.
import { afterEach, describe, expect, it } from "vitest";
import { Engine } from "../shared/workforce/engine";
import { ONBOARDING, ONBOARDING_LABEL, confirmation, onboardedLine, onboardingCount, onboardingInput, onboardingRuns, onboardingState, onboardingSteps, statusName, stoppedAgent } from "../shared/workforce/onboarding";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { duplicateMember, emptyTeam, newMember, readTeam, serializeTeam } from "../shared/workforce/team";
import { isReview, type Run, type Team } from "../shared/workforce/types";
import { updateEntries } from "../shared/workforce/update";
import { runsStatus } from "../shared/workforce/workflow";
import { fakeHost, say, serve, type Stub } from "./stub";

const sam = newMember("human", { name: "Sam", role: "Owner" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: sam.id, model: { provider: "openai", model: "stub-model", effort: "" } });
const base = (): Team => ({ ...emptyTeam(), company: { name: "Kite Works", mission: "Kites for every school." }, members: [sam, atlas] });
const apply = (team: Team, ...ops: TeamOp[]): Team => ops.reduce((t, op) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; }, team);
const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });
const onboard = async (team: Team, answer: string) => {
  const stub = await serve(() => ({ json: say(answer) }));
  stubs.push(stub);
  const host = fakeHost(team, stub.url);
  const run = await new Engine(host).start(atlas.id, onboardingInput(host.team()), ONBOARDING, { direct: true }).done;
  return { host, run, stub, member: host.team().members.find((m) => m.id === atlas.id)! };
};

describe("spec section 29: agent onboarding", () => {
  it("test vectors: what confirms, and the note that is kept", () => {
    expect(confirmation("CONFIRMED\n- I keep reports to one page.")).toBe("- I keep reports to one page.");
    expect(confirmation("**Confirmed.**\nI will ask first.")).toBe("I will ask first.");
    expect(confirmation("CONFIRMED: I will ask first.")).toBe("I will ask first.");
    expect(confirmation("I have read everything.")).toBeNull();
    expect(confirmation("\n\n  confirmed\n\n1. One\n2. Two")).toBe("1. One\n2. Two");
    expect(confirmation("")).toBeNull();
    expect(confirmation(`CONFIRMED\n${"x".repeat(700)}`)).toHaveLength(600);
  });

  it("test vector: confirmed one minute before a page was changed is Pages changed; one minute after, Onboarded", () => {
    const team = apply(base(), { type: "ontology.save", page: { id: "p1", title: "Customers", text: "Cafes." } });
    const changed = Date.parse(team.ontology![0].updatedAt);
    const at = (ms: number) => ({ ...atlas, onboardedAt: new Date(changed + ms).toISOString() });
    expect(onboardingState(at(-60_000), team)).toBe("stale");
    expect(onboardingState(at(60_000), team)).toBe("confirmed");
    expect(onboardingState(atlas, team)).toBe("none");
    expect(onboardingState(at(60_000), team, true)).toBe("running");
    expect(Object.values(ONBOARDING_LABEL)).toEqual(["Not onboarded", "Onboarding…", "Onboarded", "Pages changed"]);
  });

  it("test vector: a member that was never onboarded is written without onboardedAt and onboardingNote; a copy starts without them", () => {
    expect(serializeTeam(base())).not.toContain("onboard");
    const done = { ...atlas, onboardedAt: "2026-12-29T01:00:00.000Z", onboardingNote: "I will ask first." };
    const read = readTeam(JSON.parse(serializeTeam({ ...base(), members: [sam, done] })));
    expect(read.members[1]).toMatchObject({ onboardedAt: "2026-12-29T01:00:00.000Z", onboardingNote: "I will ask first." });
    const copy = duplicateMember(done);
    expect("onboardedAt" in copy || "onboardingNote" in copy).toBe(false);
    // A note without a time says nothing, and a person is never onboarded.
    expect(serializeTeam(readTeam({ ...JSON.parse(serializeTeam(base())), members: [{ ...sam, onboardedAt: "2026-12-29T01:00:00.000Z" }, { ...atlas, onboardingNote: "x" }] }))).not.toContain("onboard");
  });

  it("the task holds every ontology page whole, after the four things to read", () => {
    const team = apply(base(), { type: "ontology.save", page: { id: "p1", title: "Customers", text: "Cafes." } }, { type: "ontology.save", page: { id: "p2", title: "Policies", text: "y".repeat(20_000) } });
    const input = onboardingInput(team);
    expect(input.startsWith("This is your onboarding at Kite Works. Read all of it before you answer.\n1. Read the company profile and the goals above.\n2. Read every page of the Company Ontology below.\n3. Read what Sam told all agents, above.\n4. Read your role, what you answer for, who you report to and your teams.\nThen answer with the word CONFIRMED alone on the first line")).toBe(true);
    expect(input).toContain("\n\n## Customers\nCafes.\n\n## Policies\n" + "y".repeat(20_000));
    expect(input.endsWith("y".repeat(20_000))).toBe(true);
    // Thirty of the longest pages are more than one task holds: each gets an equal share.
    const long = onboardingInput({ ...base(), ontology: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, title: `Page ${i}`, text: "z".repeat(20_000), updatedAt: "2026-12-30T00:00:00.000Z" })) });
    expect(long.match(/z+/g)!.filter((z) => z.length > 9).map((z) => z.length)).toEqual(Array(30).fill(13_333));
    expect(onboardingSteps(team).map((s) => s.title)).toEqual(["Company Profile", "Company Ontology", "What the CEO told all agents", "Role and team", "Confirmation"]);
    expect(onboardingSteps(team)[1].points).toEqual(["2 pages: Customers, Policies"]);
    expect(onboardingSteps(base())[1].points).toEqual(["No pages yet"]);
    expect(onboardingSteps(base())[2].points).toEqual(["Nothing yet"]);
  });

  it("an answer that starts with the word makes the agent Confirmed, with the time and the note", async () => {
    const { host, run, member, stub } = await onboard(base(), "CONFIRMED\n- I keep reports to one page.\nQuestion: who signs off refunds?");
    expect(run).toMatchObject({ origin: "onboarding", status: "succeeded" });
    expect(member.onboardingNote).toBe("- I keep reports to one page.\nQuestion: who signs off refunds?");
    expect(onboardingState(member, host.team())).toBe("confirmed");
    expect(onboardingCount(host.team())).toEqual({ confirmed: 1, active: 1 });
    expect(onboardedLine(host.team())).toBe("1 of 1 active agent onboarded");
    expect(onboardedLine({ ...host.team(), members: [] })).toBe("No active agent yet");
    expect(onboardingRuns(host.runs).map((r) => r.id)).toEqual([run.id]);
    // It is not a CEO Update, starts no look back and gives no standing instruction.
    expect(updateEntries(host.runs)).toEqual([]);
    expect(host.runs.some(isReview)).toBe(false);
    expect(stub.seen).toHaveLength(1);
    expect(member.memory ?? []).toEqual([]);
  });

  it("any other answer confirms nothing, and the run is there to read", async () => {
    const { run, member } = await onboard(base(), "I have read everything.");
    expect(run.status).toBe("succeeded");
    expect(run.output).toBe("I have read everything.");
    expect("onboardedAt" in member).toBe(false);
  });

  it("onboarding again replaces the time and the note", async () => {
    const first = await onboard(base(), "CONFIRMED\nFirst.");
    const again = await onboard({ ...first.host.team(), members: first.host.team().members.map((m) => (m.id === atlas.id ? { ...m, onboardedAt: "2020-01-01T00:00:00.000Z" } : m)) }, "CONFIRMED\nSecond.");
    expect(again.member.onboardingNote).toBe("Second.");
    expect(again.member.onboardedAt).not.toBe("2020-01-01T00:00:00.000Z");
  });

  it("a run started for a stopped agent fails at once with the line that says how to give it work", async () => {
    const stub = await serve(() => ({ json: say("Done.") }));
    stubs.push(stub);
    const host = fakeHost({ ...base(), members: [sam, { ...atlas, enabled: false }] }, stub.url);
    const run = await new Engine(host).start(atlas.id, "Hello", "task", {}).done;
    expect(run).toMatchObject({ status: "failed", error: "Atlas is stopped. Set it to Active on the Agent page to give it work." });
    expect(stub.seen).toHaveLength(0);
    expect(stoppedAgent("Nova")).toBe("Nova is stopped. Set it to Active on the Agent page to give it work.");
    expect([statusName({ enabled: true }), statusName({ enabled: false })]).toEqual(["Active", "Stopped"]);
  });

  it("test vector: the row shows the status and the last executions of the onboarding runs", () => {
    const at = (id: string, status: "succeeded" | "failed", startedAt: string) => ({ id, origin: "onboarding", status, startedAt, endedAt: startedAt, parentRunId: null, error: status === "failed" ? "No key." : "" }) as unknown as Run;
    const { state, marks, error } = runsStatus(onboardingRuns([at("b", "succeeded", "2026-12-31T02:00:00.000Z"), at("a", "failed", "2026-12-31T01:00:00.000Z")]));
    expect([state, error, [...marks].reverse().map((m) => m.state)]).toEqual(["completed", "", ["failed", "completed"]]);
    expect(runsStatus([]).state).toBe("never");
  });
});
