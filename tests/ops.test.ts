// The checked operations the window sends to change the team (shared/workforce/ops.ts).
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { emptyTeam, newCard, newConnector, newMember, newSchedule, newSkill, starterTeam } from "../shared/workforce/team";
import type { Team } from "../shared/workforce/types";

const apply = (team: Team, op: Parameters<typeof applyOp>[1]) => {
  const r = applyOp(team, op);
  if (!r.ok) throw new Error(r.error);
  return r.team;
};
const named = (team: Team, name: string) => team.members.find((m) => m.name === name)!;

describe("team operations", () => {
  it("offers the starter team only when there are no members", () => {
    const team = apply(emptyTeam(), { type: "starter" });
    expect(team.members.map((m) => m.name)).toEqual(["You", "Atlas", "Nova", "Quill"]);
    expect(applyOp(team, { type: "starter" })).toMatchObject({ ok: false });
  });

  it("saves a member and refuses a manager loop made through the editor", () => {
    const team = starterTeam();
    const atlas = named(team, "Atlas");
    const nova = named(team, "Nova");
    const renamed = apply(team, { type: "member.save", member: { ...nova, role: "Analyst" } });
    expect(named(renamed, "Nova").role).toBe("Analyst");
    const loop = applyOp(team, { type: "member.save", member: { ...atlas, managerId: nova.id } });
    expect(loop).toEqual({ ok: false, error: "Atlas cannot report to Nova, because Nova already reports to Atlas (directly or through other managers)." });
    expect(applyOp(team, { type: "member.save", member: { ...nova, name: "  " } })).toMatchObject({ ok: false, error: "Give the member a name." });
  });

  it("adds a new member under the chosen manager", () => {
    const team = starterTeam();
    const added = apply(team, { type: "member.save", member: newMember("agent", { name: "Echo", managerId: named(team, "Nova").id }) });
    expect(named(added, "Echo").managerId).toBe(named(team, "Nova").id);
    expect(applyOp(team, { type: "member.save", member: newMember("agent", { name: "Echo", managerId: "missing" }) })).toMatchObject({ ok: false });
  });

  it("keeps a schedule's later last run when the editor saves an older copy", () => {
    const team = starterTeam();
    const schedule = { ...newSchedule(), prompt: "Brief me" };
    const withSchedule = apply(team, { type: "member.save", member: { ...named(team, "Nova"), schedules: [schedule] } });
    const fired = { ...withSchedule, members: withSchedule.members.map((m) => (m.name === "Nova" ? { ...m, schedules: [{ ...schedule, lastRunAt: "2026-12-24T09:00:00Z" }] } : m)) };
    const saved = apply(fired, { type: "member.save", member: { ...named(withSchedule, "Nova"), role: "Analyst" } });
    expect(named(saved, "Nova").schedules[0].lastRunAt).toBe("2026-12-24T09:00:00Z");
  });

  it("changes settings and checks the mode and the coordinator", () => {
    const team = starterTeam();
    expect(apply(team, { type: "settings", patch: { mode: "kanban", reviewBeforeDone: false } })).toMatchObject({ mode: "kanban", reviewBeforeDone: false });
    expect(applyOp(team, { type: "settings", patch: { mode: "swarm" as never } })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "settings", patch: { coordinatorId: named(team, "You").id } })).toMatchObject({ ok: false, error: "The coordinator must be an agent on the team." });
    expect(apply(team, { type: "settings", patch: { coordinatorId: named(team, "Nova").id } }).coordinatorId).toBe(named(team, "Nova").id);
  });

  it("checks connector URLs and removes a deleted connector or skill from its members", () => {
    let team = starterTeam();
    const connector = { ...newConnector(), name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp" };
    const skill = { ...newSkill(), name: "House style" };
    expect(applyOp(team, { type: "connector.save", connector: { ...connector, url: "http://example.com/mcp" } })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "connector.save", connector: { ...connector, url: "https://user:pass@example.com/mcp" } })).toMatchObject({ ok: false });
    team = apply(team, { type: "connector.save", connector });
    team = apply(team, { type: "skill.save", skill });
    team = apply(team, { type: "member.save", member: { ...named(team, "Quill"), connectorIds: [connector.id], skillIds: [skill.id] } });
    team = apply(team, { type: "connector.delete", id: connector.id });
    team = apply(team, { type: "skill.delete", id: skill.id });
    expect(named(team, "Quill")).toMatchObject({ connectorIds: [], skillIds: [] });
  });

  it("adds, edits, moves, comments on and deletes cards without losing what agents wrote", () => {
    let team = starterTeam();
    const card = newCard({ title: "Write the brief", status: "todo", assigneeId: named(team, "Quill").id });
    team = apply(team, { type: "card.save", card });
    expect(team.cards[0]).toMatchObject({ title: "Write the brief", status: "todo", createdBy: "admin" });
    // An agent finished the card while the editor was open.
    team = { ...team, cards: team.cards.map((c) => ({ ...c, status: "running" as const, runningOn: "PC", result: "The brief", comments: [{ by: named(team, "Quill").id, at: "2026-12-24T09:00:00Z", text: "Drafted." }] })) };
    team = apply(team, { type: "card.save", card: { ...card, title: "Write the long brief", status: "review" } });
    expect(team.cards[0]).toMatchObject({ title: "Write the long brief", status: "review", runningOn: "", result: "The brief" });
    expect(team.cards[0].comments).toHaveLength(1);
    team = apply(team, { type: "card.comment", id: card.id, text: " Looks good " });
    expect(team.cards[0].comments.at(-1)).toMatchObject({ by: "admin", text: "Looks good" });
    expect(applyOp(team, { type: "card.comment", id: card.id, text: "  " })).toMatchObject({ ok: false });
    expect(apply(team, { type: "card.move", id: card.id, status: "done" }).cards[0].status).toBe("done");
    expect(applyOp(team, { type: "card.move", id: card.id, status: "archived" as never })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "card.save", card: { ...card, assigneeId: "missing" } })).toMatchObject({ ok: false });
    expect(apply(team, { type: "card.delete", id: card.id }).cards).toEqual([]);
  });

  it("deleting a member moves its reports up and frees its cards", () => {
    let team = starterTeam();
    const atlas = named(team, "Atlas");
    team = apply(team, { type: "card.save", card: newCard({ title: "Plan", status: "todo", assigneeId: atlas.id }) });
    team = apply(team, { type: "member.delete", id: atlas.id });
    expect(named(team, "Nova").managerId).toBe(named(team, "You").id);
    expect(team.cards[0].assigneeId).toBeNull();
    expect(team.coordinatorId).toBeNull();
  });
});
