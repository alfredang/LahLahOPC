// Spec section 24: company goals, a project's goal, and the CEO's own notes.
import { afterEach, describe, expect, it } from "vitest";
import { Engine, TOOL_DEFS } from "../shared/workforce/engine";
import { applyOp } from "../shared/workforce/ops";
import { projectText, systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, parseTeam, readTeam, searchCeoNotes, serializeTeam, sortedCeoNotes } from "../shared/workforce/team";
import type { TeamOp } from "../shared/workforce/ops";
import { CEO_NOTES_MAX, GOALS_MAX, type Team } from "../shared/workforce/types";
import { fakeHost, say, serve, type Stub } from "./stub";

const P = "11111111-1111-4111-8111-111111111111";
const sam = newMember("human", { name: "Sam", role: "Owner" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: sam.id });
const base = (): Team => ({ ...emptyTeam(), members: [sam, atlas], projects: [{ id: P, name: "Launch" }] });
const apply = (team: Team, ...ops: TeamOp[]): Team => ops.reduce((t, op) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; }, team);
const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });

describe("spec section 24: the two ladders", () => {
  it("test vector: a project with a goal has `It serves the goal` under its heading in the prompt", () => {
    const team = apply(base(), { type: "goal.save", goal: { id: "g1", name: "Open a second shop" } }, { type: "project.save", project: { id: P, name: "Launch", goal: "Open a second shop", about: "The kite launch in March." } });
    expect(team.projects![0]).toEqual({ id: P, name: "Launch", goal: "Open a second shop", about: "The kite launch in March." });
    expect(projectText(team, P)).toBe("## The Launch project\nIt serves the goal: Open a second shop.\nThe kite launch in March.");
    expect(systemPrompt(team, atlas, new Date(), undefined, { projectId: P })).toContain("## The Launch project\nIt serves the goal: Open a second shop.\nThe kite launch in March.");
    // With a goal and nothing about it, the goal is all it says; without either, as before.
    expect(projectText(apply(team, { type: "project.save", project: { id: P, name: "Launch", goal: "Open a second shop" } }), P)).toBe("## The Launch project\nIt serves the goal: Open a second shop.");
    expect(projectText(base(), P)).toBe("## The Launch project\nThis task is part of this project.");
    // A goal kept by another app is a name here: it is read and written as it is.
    const other = readTeam({ ...JSON.parse(serializeTeam(base())), projects: [{ id: P, name: "Launch", goal: "  Win   the cup " }] });
    expect(other.projects![0].goal).toBe("Win the cup");
    expect("goals" in other).toBe(false);
  });

  it("test vector: a team file without goals or ceoNotes, and a project without a goal, are written exactly as before", () => {
    const text = serializeTeam(base());
    expect(text).not.toMatch(/"goals"|"ceoNotes"|"goal"/);
    expect(serializeTeam(parseTeam(text))).toBe(text);
    const raw = { ...JSON.parse(text), goals: [], ceoNotes: [], projects: [{ id: P, name: "Launch", goal: "" }] };
    expect(serializeTeam(readTeam(raw))).toBe(text);
    // What cannot be read is skipped, and what says nothing is left out.
    const full = readTeam({ ...JSON.parse(text),
      goals: [{ id: "g1", name: " Open a   second shop ", achieved: false, colour: "red" }, { id: "g2", name: "Hire a baker", achieved: true }, { id: "g1", name: "Twice" }, { name: "No id" }, { id: "g3", name: " " }],
      ceoNotes: [{ id: "n1", text: " Call the landlord\nabout the lease ", at: "2026-12-28T01:00:00.000Z", pinned: false }, { id: "n2", text: "Idea: kite club", at: "2026-12-27T01:00:00.000Z", pinned: true }, { id: "n3", text: " " }, "x"] });
    expect(full.goals).toEqual([{ id: "g1", name: "Open a second shop", colour: "red" }, { id: "g2", name: "Hire a baker", achieved: true }]);
    expect(full.ceoNotes).toEqual([{ id: "n1", text: "Call the landlord\nabout the lease", at: "2026-12-28T01:00:00.000Z" }, { id: "n2", text: "Idea: kite club", at: "2026-12-27T01:00:00.000Z", pinned: true }]);
    expect(serializeTeam(parseTeam(serializeTeam(full)))).toBe(serializeTeam(full));
  });

  it("test vector: a prompt built for a company with CEO notes contains none of their text, and no tool touches them", async () => {
    const team = apply(base(), { type: "note.save", note: { id: "n1", text: "Zanzibar is where I want the offsite" } }, { type: "note.save", note: { id: "n2", text: "Quokka mascot idea" } }, { type: "note.pin", id: "n2", pinned: true },
      { type: "goal.save", goal: { id: "g1", name: "Open a second shop" } });
    for (const projectId of [undefined, P]) {
      const prompt = systemPrompt(team, atlas, new Date(), undefined, { projectId });
      expect(prompt).not.toMatch(/Zanzibar|Quokka|ceoNotes/i);
    }
    // The whole request an agent's model gets: the prompt, the tools and their descriptions.
    const stub = await serve(() => ({ json: say("Done.") }));
    stubs.push(stub);
    await new Engine(fakeHost(team, stub.url)).start(atlas.id, "What is on my mind?", "task", { projectId: P }).done;
    expect(stub.seen.length).toBeGreaterThan(0);
    for (const req of stub.seen) expect(JSON.stringify(req.body)).not.toMatch(/Zanzibar|Quokka|ceoNotes|ceo_notes/i);
    expect(stub.seen.some((req) => JSON.stringify(req.body).includes("## The Launch project"))).toBe(true);
    expect(Object.keys(TOOL_DEFS).filter((name) => /note|ceo/i.test(name))).toEqual([]);
  });

  it("goals are added, renamed, ticked as achieved and removed; a project follows its goal's name", () => {
    let team = apply(base(), { type: "goal.save", goal: { id: "g1", name: "  Open a   second shop " } }, { type: "goal.save", goal: { id: "g2", name: "Hire a baker" } });
    expect(team.goals).toEqual([{ id: "g1", name: "Open a second shop" }, { id: "g2", name: "Hire a baker" }]);
    expect(applyOp(team, { type: "goal.save", goal: { id: "g3", name: "open a second SHOP" } })).toEqual({ ok: false, error: "That goal is already there." });
    expect(applyOp(team, { type: "goal.save", goal: { id: "g3", name: " " } })).toEqual({ ok: false, error: "Say what the goal is." });
    team = apply(team, { type: "project.save", project: { id: P, name: "Launch", goal: "Open a second shop" } }, { type: "goal.achieve", id: "g1", achieved: true });
    expect(team.goals![0]).toEqual({ id: "g1", name: "Open a second shop", achieved: true });
    // Renamed: the tick stays, and the project names the new goal. A save without `goal` keeps it.
    team = apply(team, { type: "goal.save", goal: { id: "g1", name: "Open two shops" } }, { type: "project.save", project: { id: P, name: "Launch", about: "Kites." } });
    expect(team.goals![0]).toEqual({ id: "g1", name: "Open two shops", achieved: true });
    expect(team.projects![0]).toEqual({ id: P, name: "Launch", goal: "Open two shops", about: "Kites." });
    team = apply(team, { type: "goal.achieve", id: "g1", achieved: false });
    expect("achieved" in team.goals![0]).toBe(false);
    // Removed: the project stays and serves no goal. The last goal gone, nothing about goals is stored.
    team = apply(team, { type: "goal.delete", id: "g1" }, { type: "goal.delete", id: "g2" });
    expect("goals" in team).toBe(false);
    expect(team.projects![0]).toEqual({ id: P, name: "Launch", about: "Kites." });
    let many = base();
    for (let i = 0; i < GOALS_MAX; i++) many = apply(many, { type: "goal.save", goal: { id: `g${i}`, name: `Goal ${i}` } });
    expect(applyOp(many, { type: "goal.save", goal: { id: "more", name: "One more" } })).toEqual({ ok: false, error: `A company can have ${GOALS_MAX} goals.` });
  });

  it("CEO notes: newest first with pinned ones on top, edited, searched and deleted", () => {
    let team = apply(base(), { type: "note.save", note: { id: "n1", text: " Call the landlord " } }, { type: "note.save", note: { id: "n2", text: "Idea: a kite club\nfor schools" } });
    expect(team.ceoNotes!.map((n) => n.id)).toEqual(["n2", "n1"]);
    expect(team.ceoNotes![1]).toMatchObject({ id: "n1", text: "Call the landlord" });
    expect(Date.parse(team.ceoNotes![0].at)).not.toBeNaN();
    const at = team.ceoNotes![1].at;
    team = apply(team, { type: "note.save", note: { id: "n1", text: "Call the landlord about the lease" } }, { type: "note.pin", id: "n1", pinned: true });
    expect(team.ceoNotes![1]).toEqual({ id: "n1", text: "Call the landlord about the lease", at, pinned: true });
    const dated = [{ id: "a", text: "Old", at: "2026-12-01T00:00:00Z" }, { id: "b", text: "New", at: "2026-12-20T00:00:00Z" }, { id: "c", text: "Pinned and old", at: "2026-11-01T00:00:00Z", pinned: true as const }];
    expect(sortedCeoNotes(dated).map((n) => n.id)).toEqual(["c", "b", "a"]);
    expect(searchCeoNotes(dated, " OLD pinned ").map((n) => n.id)).toEqual(["c"]);
    expect(searchCeoNotes(dated, "").length).toBe(3);
    team = apply(team, { type: "note.pin", id: "n1", pinned: false });
    expect("pinned" in team.ceoNotes![1]).toBe(false);
    expect(applyOp(team, { type: "note.save", note: { id: "n3", text: "  " } })).toEqual({ ok: false, error: "Write the note first." });
    expect(applyOp(team, { type: "note.pin", id: "gone", pinned: true })).toEqual({ ok: false, error: "That note no longer exists." });
    team = apply(team, { type: "note.delete", id: "n1" }, { type: "note.delete", id: "n2" });
    expect("ceoNotes" in team).toBe(false);
    let many = base();
    for (let i = 0; i < CEO_NOTES_MAX; i++) many = apply(many, { type: "note.save", note: { id: `n${i}`, text: `Note ${i}` } });
    expect(applyOp(many, { type: "note.save", note: { id: "more", text: "One more" } }).ok).toBe(false);
  });
});
