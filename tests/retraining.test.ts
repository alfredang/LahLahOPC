// Spec section 79: every month every agent goes through the Company Ontology again, and one that missed it is flagged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import { Engine } from "../shared/workforce/engine";
import { onboardingState } from "../shared/workforce/onboarding";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { RETRAINING, changedTraining, lastSession, longDay, missedBanner, nextSession, owedRetraining, readTraining, retrainingInput, retrainingLine, retrainingNote, retrainingState, retrainingSteps, trainingOf } from "../shared/workforce/retraining";
import { duplicateMember, emptyTeam, newMember, readTeam, serializeTeam } from "../shared/workforce/team";
import { isReview, type Member, type Run, type Team } from "../shared/workforce/types";
import { updateEntries } from "../shared/workforce/update";
import { fakeHost, say, serve, type Stub } from "./stub";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });
const ZONE = "Asia/Singapore";
/** A time on a clock in Singapore. */
const sg = (text: string) => new Date(`${text}:00+08:00`);
const sam = newMember("human", { name: "Sam", role: "Owner" });
const agent = (name: string, patch: Partial<Member> = {}) => newMember("agent", { name, managerId: sam.id, model: { provider: "openai", model: "stub-model", effort: "" }, ...patch });
const learned = sg("2027-01-02T10:00").toISOString();
const atlas = agent("Atlas", { onboardedAt: learned, onboardingNote: "I will ask first." });
const training = { on: true, day: 1, since: sg("2027-01-10T00:00").toISOString() };
const team = (members: Member[] = [atlas], patch: Partial<Team> = {}): Team => ({ ...emptyTeam(), company: { name: "Kite Works", mission: "Kites for every school." }, members: [sam, ...members], ontologyTraining: training, ...patch });
const run = (member: Member, startedAt: Date, status: Run["status"] = "failed"): Run => ({ id: crypto.randomUUID(), memberId: member.id, origin: RETRAINING, parentRunId: null, status, startedAt: startedAt.toISOString(), input: "", output: "", steps: [], error: "" }) as unknown as Run;
const stands = (m: Member, at: string, t = team([m]), runs: Run[] = []) => retrainingState(m, t, runs, sg(at), ZONE);

describe("spec section 79: the sessions and where an agent stands", () => {
  it("test vector: before the first session nobody is flagged, and the line names its day", () => {
    for (const at of ["2027-01-20T12:00", "2027-02-01T08:59"]) {
      expect(lastSession(training, sg(at), ZONE)).toBeNull();
      expect(stands(atlas, at)).toBe("none");
      expect(owedRetraining(team(), [], sg(at), ZONE)).toBeNull();
      expect(retrainingLine(team(), [], sg(at), ZONE)).toBe("The first is on 1 February 2027");
    }
    // Until `since` is there no session has taken place.
    expect(lastSession({ on: true, day: 1 }, sg("2027-06-15T12:00"), ZONE)).toBeNull();
    expect(stands(atlas, "2027-06-15T12:00", team([atlas], { ontologyTraining: undefined }))).toBe("none");
  });

  it("test vector: due for a day, then missed, then re-trained until the next session", () => {
    expect(stands(atlas, "2027-02-01T09:00")).toBe("due");
    expect(stands(atlas, "2027-02-02T08:59")).toBe("due");
    expect(stands(atlas, "2027-02-02T09:00")).toBe("missed");
    const done = { ...atlas, trainedAt: sg("2027-02-03T11:00").toISOString() };
    expect(stands(done, "2027-02-03T11:00")).toBe("trained");
    expect(stands(done, "2027-03-01T08:59")).toBe("trained");
    expect(stands(done, "2027-03-01T09:00")).toBe("due");
    expect(stands(atlas, "2027-02-03T11:00", team(), [run(atlas, sg("2027-02-03T11:00"), "running")])).toBe("running");
    // A stopped agent is flagged as well.
    expect(stands({ ...atlas, enabled: false }, "2027-02-02T09:00")).toBe("missed");
  });

  it("test vector: onboarded after the session is re-trained", () => {
    expect(stands(agent("Nova", { onboardedAt: sg("2027-02-01T10:00").toISOString() }), "2027-02-20T12:00")).toBe("trained");
  });

  it("test vector: who is owed it, one after the other, tried again the next day and at most three times", () => {
    const outside = agent("Outside", { onboardedAt: learned, a2a: { url: "https://agents.example/card.json" } }), stopped = { ...agent("Stopped", { onboardedAt: learned }), enabled: false }, nova = agent("Nova", { onboardedAt: learned }), done = agent("Done", { trainedAt: sg("2027-02-01T09:00").toISOString() });
    const all = team([outside, stopped, done, atlas, nova]), owed = (at: string, runs: Run[] = []) => owedRetraining(all, runs, sg(at), ZONE)?.name ?? null;
    expect(owed("2027-02-01T09:00")).toBe("Atlas");
    // While one is at it nobody else starts.
    expect(owed("2027-02-01T09:01", [run(atlas, sg("2027-02-01T09:00"), "running")])).toBeNull();
    const one = [run(atlas, sg("2027-02-01T09:05"))], only = team([atlas]), alone = (at: string, runs: Run[]) => owedRetraining(only, runs, sg(at), ZONE)?.name ?? null;
    expect(owed("2027-02-01T20:00", one)).toBe("Nova");
    expect(alone("2027-02-01T20:00", one)).toBeNull();
    expect(alone("2027-02-02T09:04", one)).toBeNull();
    expect(alone("2027-02-02T09:05", one)).toBe("Atlas");
    const three = ["2027-02-01T09:05", "2027-02-02T09:05", "2027-02-03T09:05"].map((t) => run(atlas, sg(t)));
    expect(alone("2027-02-20T09:00", three.slice(1))).toBe("Atlas");
    expect(alone("2027-02-20T09:00", three)).toBeNull();
    expect(alone("2027-03-01T09:00", three)).toBe("Atlas");
  });

  it("test vector: an agent that never learned is owed it for three days and is never flagged", () => {
    const nova = agent("Nova"), t = team([nova]);
    expect(owedRetraining(t, [], sg("2027-02-01T09:00"), ZONE)?.name).toBe("Nova");
    expect(owedRetraining(t, [], sg("2027-02-04T08:59"), ZONE)?.name).toBe("Nova");
    expect(owedRetraining(t, [], sg("2027-02-04T09:00"), ZONE)).toBeNull();
    for (const at of ["2027-02-01T09:00", "2027-02-20T09:00"]) expect(stands(nova, at)).toBe("none");
  });

  it("test vector: another day of the month, and a day the file should not have", () => {
    expect(lastSession({ ...training, day: 15 }, sg("2027-03-01T12:00"), ZONE)).toEqual(sg("2027-02-15T09:00"));
    expect(nextSession({ ...training, day: 15 }, sg("2027-03-01T12:00"), ZONE)).toEqual(sg("2027-03-15T09:00"));
    expect(nextSession(training, sg("2027-12-20T12:00"), ZONE)).toEqual(sg("2028-01-01T09:00"));
    expect(readTraining({ day: 31 })).toEqual({ on: true, day: 28 });
    expect(readTraining({ on: false, day: 0 })).toEqual({ on: false, day: 1 });
    expect(trainingOf({})).toEqual({ on: true, day: 1 });
  });

  it("test vector: off, nobody is owed or flagged", () => {
    const off = team([atlas], { ontologyTraining: { ...training, on: false } }), at = sg("2027-02-20T12:00");
    expect(owedRetraining(off, [], at, ZONE)).toBeNull();
    expect(retrainingState(atlas, off, [], at, ZONE)).toBe("none");
    expect(retrainingLine(off, [], at, ZONE)).toBe("Off");
    expect(retrainingLine(team([{ ...atlas, enabled: false }]), [], at, ZONE)).toBe("No active agent yet");
    expect(retrainingNote(atlas, off, at, ZONE)).toBe("Last learned 2 January 2027. Re-training is off.");
  });

  it("test vector: the row's line counts the active ones, and the stopped one that missed it", () => {
    const trainedAt = sg("2027-02-01T09:10").toISOString();
    const t = team([atlas, agent("Nova", { trainedAt }), agent("Quill", { trainedAt }), { ...agent("Old", { onboardedAt: learned }), enabled: false }]);
    expect(retrainingLine(t, [], sg("2027-02-02T09:00"), ZONE)).toBe("2 of 3 active agents re-trained, 2 missed it");
    expect(retrainingLine(t, [], sg("2027-02-01T12:00"), ZONE)).toBe("2 of 3 active agents re-trained");
  });

  it("says on the agent's page what was missed, and what comes next", () => {
    const at = sg("2027-02-05T12:00");
    expect(missedBanner(atlas, team(), [], at, ZONE)).toEqual(["Atlas missed the re-training on the Company Ontology of 1 February 2027.", "It last learned on 2 January 2027, so it may work from old facts."]);
    expect(missedBanner({ ...atlas, enabled: false }, team(), [], at, ZONE)![1]).toBe("It is stopped: set it to Active and save first.");
    expect(missedBanner(atlas, team(), [], sg("2027-02-01T12:00"), ZONE)).toBeNull();
    expect(retrainingNote(atlas, team(), at, ZONE)).toBe("Last learned 2 January 2027. Next re-training 1 March 2027.");
    expect(longDay("2027-01-31T20:00:00Z", ZONE)).toBe("1 February 2027");
    expect(retrainingSteps(team())).toEqual([
      { title: "Every month", points: ["Day 1 at 9:00", "Every active agent, one after the other"] }, { title: "Pages that changed", points: ["What is new since it last learned"] }, { title: "The whole Company Ontology", points: ["0 pages"] },
      { title: "Confirmation", points: ["The agent answers CONFIRMED and says what it will do differently", "One that missed it is flagged on its page"] },
    ]);
  });
});

describe("spec section 79: the task and the file", () => {
  const ontology = [{ id: "r", title: "Rules", text: "No orders after five.", updatedAt: sg("2027-01-01T12:00").toISOString() }, { id: "c", title: "Customers", text: "Cafes.", updatedAt: sg("2027-01-05T12:00").toISOString() }];
  it("test vector: the pages that changed are named and come first", () => {
    expect(retrainingInput(atlas, team([atlas], { ontology }), ZONE)).toBe([
      "This is your monthly re-training on the Company Ontology of Kite Works. You last learned it on 2027-01-02. Read all of it before you answer.",
      "1. Read the pages that changed since then first: Customers.",
      "2. Read every other page below again.",
      "3. Read the company profile and the goals, and what Sam told all agents, above.",
      'Then answer with the word CONFIRMED alone on the first line, followed by at most five short points: what is new for your work, and what you will do differently because of it. When nothing changed for your work, say so in one point and name the rule that matters most to it. If something you need is missing or two pages disagree, end with one line that starts with "Question:". Use no tools.',
    ].join("\n") + "\n\n## Customers\nCafes.\n\n## Rules\nNo orders after five.");
    const fresh = retrainingInput(agent("Nova"), team([], { ontology }), ZONE);
    expect(fresh).toContain("of Kite Works. You have not learned it before. Read all of it");
    expect(fresh).toContain("\n1. Every page is new to you.\n");
    expect(retrainingInput({ ...atlas, trainedAt: sg("2027-02-01T09:10").toISOString() }, team([], { ontology }), ZONE)).toContain("\n1. No page changed since then.\n");
  });

  it("test vector: trained after the page changed, onboarding stands at Onboarded", () => {
    const t = team([atlas], { ontology });
    expect(onboardingState(atlas, t)).toBe("stale");
    expect(onboardingState({ ...atlas, trainedAt: sg("2027-02-01T09:10").toISOString() }, t)).toBe("confirmed");
  });

  const apply = (t: Team, op: TeamOp) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; };
  it("test vector: a save of the open page keeps what the agent learned meanwhile, and a copy has neither", () => {
    const after = { ...atlas, trainedAt: sg("2027-02-03T11:00").toISOString(), trainingNote: "- One page a report." };
    const saved = apply(team([after]), { type: "member.save", member: { ...atlas, role: "Writer" } }).members[1];
    expect(saved).toMatchObject({ role: "Writer", trainedAt: after.trainedAt, trainingNote: after.trainingNote });
    const copy = duplicateMember(after);
    expect("trainedAt" in copy || "trainingNote" in copy).toBe(false);
    const back = readTeam(JSON.parse(serializeTeam(team([after]))));
    expect(back.members[1]).toMatchObject({ trainedAt: after.trainedAt, trainingNote: after.trainingNote });
    expect(back.ontologyTraining).toEqual(training);
    const plain = serializeTeam({ ...emptyTeam(), members: [sam, atlas] });
    for (const word of ["trainedAt", "trainingNote", "ontologyTraining"]) expect(plain).not.toContain(word);
  });

  it("counts the sessions from now when it is turned on or the day is changed", () => {
    const now = "2027-02-10T00:00:00.000Z";
    expect(changedTraining(training, { on: false }, now)).toEqual({ ...training, on: false });
    expect(changedTraining({ ...training, on: false }, { on: true }, now)).toEqual({ ...training, since: now });
    expect(changedTraining(training, { day: 40 }, now)).toEqual({ on: true, day: 28, since: now });
    expect(changedTraining(training, { on: true, day: 1 }, now)).toEqual(training);
    const saved = apply(team(), { type: "training.save", day: 12 }).ontologyTraining!;
    expect(saved).toMatchObject({ on: true, day: 12 });
    expect(saved.since).not.toBe(training.since);
  });
});

const serveAnswer = async (answer: string): Promise<Stub> => {
  const s = await serve(() => ({ json: say(answer) }));
  cleanup.push(() => s.close());
  return s;
};

describe("spec section 79: the run", () => {
  const go = async (m: Member, answer: string) => {
    const s = await serveAnswer(answer), host = fakeHost(team([m]), s.url, { clock: sg("2027-02-03T11:00") });
    const made = await new Engine(host).start(m.id, retrainingInput(m, host.team()), RETRAINING, { direct: true }).done;
    return { host, made, seen: s.seen, member: host.team().members.find((x) => x.id === m.id)! };
  };
  it("keeps the time and the note when the agent confirms, and is no CEO Update, no look back and no instruction", async () => {
    const { host, made, seen, member } = await go(atlas, "CONFIRMED\n- Beans cost more from March.");
    expect(made).toMatchObject({ origin: "retraining", status: "succeeded" });
    expect(member).toMatchObject({ trainingNote: "- Beans cost more from March.", onboardedAt: learned, onboardingNote: "I will ask first." });
    expect(Date.parse(member.trainedAt!)).toBe(sg("2027-02-03T11:00").getTime());
    expect(updateEntries(host.runs)).toEqual([]);
    expect(host.runs.some(isReview)).toBe(false);
    expect(seen).toHaveLength(1);
    expect(member.memory ?? []).toEqual([]);
  });
  it("onboards an agent that never was, and any other answer confirms nothing", async () => {
    const { member } = await go(agent("Nova"), "CONFIRMED: I know it now.");
    expect(member).toMatchObject({ trainingNote: "I know it now.", onboardingNote: "I know it now." });
    expect(member.onboardedAt).toBe(member.trainedAt);
    expect("trainedAt" in (await go(atlas, "I have read it.")).member).toBe(false);
  });
});

describe("spec section 79: in the app", () => {
  async function app(t: Team, answer = "CONFIRMED\n- Done.", device = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retraining-")), models = await serveAnswer(answer);
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = new WorkforceStore(dir, { available: () => true, encrypt: (s) => Buffer.from(s).reverse(), decrypt: (b) => Buffer.from(b).reverse().toString() });
    store.setTeam(t);
    store.setDevice({ consent: true, runOnThisDevice: true, baseUrls: { openai: `${models.url}/v1` }, ...device });
    store.setSecret(secretName.provider("openai"), "sk-test");
    const host = new WorkforceHost({ store, planner: { get: emptyData, set: () => {} }, fetch, openBrowser: async () => {}, appVersion: "0", deviceName: "SAM-PC", send: () => {}, warning: null });
    cleanup.push(() => host.stop());
    const look = () => (host as unknown as { checkSchedules(): void }).checkSchedules();
    const idle = async () => { for (let i = 0; i < 400 && store.runs.some((r) => r.status === "running"); i++) await new Promise((r) => setTimeout(r, 20)); };
    return { store, host, look, idle, models };
  }
  // A session that is past on any day these tests run: the settings count from long ago.
  const long = "2020-01-01T00:00:00.000Z", old = { onboardedAt: "2020-02-01T00:00:00.000Z" };

  it("the timer writes since when it is missing, and then starts one agent after the other", async () => {
    const a = agent("Atlas", old), b = agent("Nova", old);
    const { store, look, idle } = await app(team([a, b], { ontologyTraining: undefined }));
    look();
    expect(store.team.ontologyTraining).toMatchObject({ on: true, day: 1, since: expect.any(String) });
    expect(store.runs).toEqual([]);
    store.setTeam({ ...store.team, ontologyTraining: { ...store.team.ontologyTraining!, since: long } });
    look();
    look();
    expect(store.runs.map((r) => r.memberId)).toEqual([a.id]);
    await idle();
    look();
    await idle();
    look();
    expect(store.runs.map((r) => [r.memberId, r.origin, r.status])).toEqual([[b.id, "retraining", "succeeded"], [a.id, "retraining", "succeeded"]]);
    for (const m of store.team.members.filter((x) => x.kind === "agent")) expect(m.trainingNote).toBe("- Done.");
  });

  it("starts nothing on a computer where agents do not run, or without the consent", async () => {
    for (const device of [{ runOnThisDevice: false }, { consent: false }]) {
      const { store, look } = await app(team([agent("Atlas", old)], { ontologyTraining: { ...training, since: long } }), "CONFIRMED", device);
      look();
      expect(store.runs).toEqual([]);
    }
  });

  it("the buttons: one agent, and every active agent that is not at it", async () => {
    const a = agent("Atlas", old), b = agent("Nova", old), off = { ...agent("Quill", old), enabled: false };
    const { store, host, idle } = await app(team([a, b, off]));
    expect(host.retrain("nobody").ok).toBe(false);
    expect(host.retrain(off.id)).toEqual({ ok: false, error: "Quill is stopped. Set it to Active on the Agent page to give it work." });
    expect(host.retrain(a.id).ok).toBe(true);
    expect(host.retrain(a.id)).toEqual({ ok: false, error: "Atlas is being re-trained now." });
    expect(host.retrainAll()).toEqual({ ok: true, value: 1 });
    await idle();
    expect(store.team.members.filter((m) => m.trainedAt).map((m) => m.name).sort()).toEqual(["Atlas", "Nova"]);
  });
});
