// The checked operations the window sends to change the team (shared/workforce/ops.ts).
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { emptyData } from "../shared/planner";
import { agentsOffModel, emptyTeam, newCard, newConnector, newMember, newSchedule, newSkill, parseTeam, serializeTeam, setAgentsModel, starterTeam } from "../shared/workforce/team";
import { samplePlanner } from "../shared/workforce/templates";
import type { Team } from "../shared/workforce/types";

const apply = (team: Team, op: Parameters<typeof applyOp>[1], deviceDefault: Parameters<typeof applyOp>[2] = null) => {
  const r = applyOp(team, op, deviceDefault);
  if (!r.ok) throw new Error(r.error);
  return r.team;
};
const named = (team: Team, name: string) => team.members.find((m) => m.name === name)!;

describe("team operations", () => {
  it("offers a company team only when there are no members: with people, or AI agents only", () => {
    const team = apply(emptyTeam(), { type: "team.start", people: true });
    expect(team.members.map((m) => [m.name, m.kind, m.role])).toEqual([["You", "human", "CEO"], ["Atlas", "agent", "Chief of Staff"], ["Oracle", "agent", "Strategy Advisor"], ["Nova", "agent", "Market Researcher"], ["Forge", "agent", "Product Developer"], ["Echo", "agent", "Customer Service Lead"]]);
    expect(named(team, "Atlas").managerId).toBe(named(team, "You").id);
    expect(applyOp(team, { type: "team.start", people: false })).toMatchObject({ ok: false });

    const ai = apply(emptyTeam(), { type: "team.start", people: false });
    expect(ai.members).toHaveLength(5);
    expect(ai.members.every((m) => m.kind === "agent" && m.soul && m.systemPrompt)).toBe(true);
    expect([named(ai, "Atlas").managerId, ai.coordinatorId]).toEqual([null, named(ai, "Atlas").id]);
    expect(ai.members.filter((m) => m.name !== "Atlas").every((m) => m.managerId === named(ai, "Atlas").id)).toBe(true);
  });

  it("loads the sample company into an empty team only, and sample planner items into an empty planner only", () => {
    const team = apply(emptyTeam(), { type: "team.sample" });
    expect([team.members.length, team.skills.length, team.connectors.length, team.cards.length, team.company.name]).toEqual([6, 1, 1, 3, "Sunrise Bakes"]);
    expect(team.company.about).toContain("home bakery in Singapore");
    expect(team.company.vision).toContain("first bakery");
    expect(named(team, "Atlas").schedules.map((s) => [s.name, s.enabled, s.kind, s.time])).toEqual([["Morning brief", false, "daily", "08:00"]]);
    expect([named(team, "Nova").connectorIds, named(team, "Echo").skillIds]).toEqual([[team.connectors[0].id], [team.skills[0].id]]);
    expect(named(team, "Echo").memory!.map((n) => n.text)).toEqual(["Customers ask most often about delivery times and halal ingredients."]);
    expect(team.cards.map((c) => [c.status, c.createdBy, team.members.find((m) => m.id === c.assigneeId)!.name])).toEqual([["todo", "admin", "You"], ["review", "admin", "Forge"], ["done", "admin", "Echo"]]);
    expect(parseTeam(serializeTeam(team)).members).toHaveLength(6);
    expect(applyOp(team, { type: "team.sample" })).toMatchObject({ ok: false });

    const now = new Date(2026, 11, 26, 15, 0).getTime();
    const filled = samplePlanner(emptyData(), now);
    expect(filled.lists.map((l) => l.name)).toEqual(["Website launch", "Chinese New Year orders"]);
    expect(filled.items.map((i) => [i.title, i.kind, i.date === null ? null : new Date(i.date).toLocaleString("sv")])).toEqual([
      ["Choose a payment provider", "task", "2026-12-29 23:59:00"], ["Write the product pages", "task", null],
      ["Order gift boxes and ribbons", "task", "2027-01-02 23:59:00"], ["Meet the packaging supplier", "appointment", "2026-12-28 10:00:00"],
    ]);
    const inUse = { ...emptyData(), items: [{ ...filled.items[0], done: true }] };
    expect(samplePlanner(inUse, now)).toBe(inUse);
  });

  it("adds an agent from a role template under the coordinator, with a free name", () => {
    let team = apply(emptyTeam(), { type: "team.start", people: false });
    team = apply(team, { type: "member.template", template: "market-research" });
    team = apply(team, { type: "member.template", template: "finance" });
    const [nova2, ledger] = team.members.slice(-2);
    expect([nova2.name, nova2.role, nova2.managerId]).toEqual(["Nova 2", "Market Researcher", named(team, "Atlas").id]);
    expect([ledger.name, ledger.model.model, ledger.builtinTools]).toEqual(["Ledger", "claude-haiku-5-5", ["planner", "board"]]);
    expect(applyOp(team, { type: "member.template", template: "nope" })).toMatchObject({ ok: false });
    // Dropped on a box of the org chart it goes under that member, or to the top.
    expect(named(apply(team, { type: "member.template", template: "marketing", managerId: nova2.id }), "Muse").managerId).toBe(nova2.id);
    expect(named(apply(team, { type: "member.template", template: "marketing", managerId: null }), "Muse").managerId).toBeNull();
    expect(applyOp(team, { type: "member.template", template: "marketing", managerId: "gone" })).toMatchObject({ ok: false });
    // With a default model on this device, the new agent starts on it.
    const astra = apply(team, { type: "member.template", template: "sales" }, { provider: "openai", model: "gpt-6.3-astra" }).members.at(-1)!;
    expect([astra.name, astra.model]).toEqual(["Mercury", { provider: "openai", model: "gpt-6.3-astra", effort: "" }]);
    // With no members at all the new agent is the top of the chart.
    expect(apply(emptyTeam(), { type: "member.template", template: "sales" }).members[0].managerId).toBeNull();
  });

  it("keeps the business profile, the soul and the memory through the editor", () => {
    let team = apply(starterTeam(), { type: "settings", patch: { company: { name: "Acme", mission: "", about: "We sell kites to schools." } } });
    expect(team.company).toEqual({ name: "Acme", mission: "", about: "We sell kites to schools." });
    team = apply(team, { type: "settings", patch: { company: { name: "Acme", mission: "", about: "  " } } });
    expect("about" in team.company).toBe(false);
    // The vision is saved, cut and dropped when empty in the same way, and fields a newer app wrote are kept.
    team = apply({ ...team, company: { ...team.company, later: 1 } as never }, { type: "settings", patch: { company: { name: "Acme", mission: "", vision: "A kite in every school." } } });
    expect(team.company).toEqual({ name: "Acme", mission: "", vision: "A kite in every school.", later: 1 });
    team = apply(team, { type: "settings", patch: { company: { name: "Acme", mission: "", vision: "x".repeat(2500) } } });
    expect(team.company.vision).toHaveLength(2000);
    team = apply(team, { type: "settings", patch: { company: { name: "Acme", mission: "", vision: " " } } });
    expect("vision" in team.company).toBe(false);

    const nova = named(team, "Nova");
    team = apply(team, { type: "memory.add", id: nova.id, text: "  The owner \n prefers short reports  " });
    team = apply(team, { type: "memory.add", id: nova.id, text: "Kites sell best in March." });
    expect(named(team, "Nova").memory!.map((n) => n.text)).toEqual(["The owner prefers short reports", "Kites sell best in March."]);
    expect(applyOp(team, { type: "memory.add", id: nova.id, text: " \n " })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "memory.add", id: named(team, "You").id, text: "x" })).toMatchObject({ ok: false });
    // The editor saves a draft opened before the notes existed: the notes stay, the soul is saved.
    team = apply(team, { type: "member.save", member: { ...nova, soul: "# Nova\nCurious." } });
    expect([named(team, "Nova").soul, named(team, "Nova").memory!.length]).toEqual(["# Nova\nCurious.", 2]);
    team = apply(team, { type: "member.save", member: { ...named(team, "Nova"), soul: "", memory: [] } });
    expect(["soul" in named(team, "Nova"), named(team, "Nova").memory!.length]).toEqual([false, 2]);
    team = apply(team, { type: "memory.drop", id: nova.id, note: named(team, "Nova").memory![0] });
    expect(named(team, "Nova").memory!.map((n) => n.text)).toEqual(["Kites sell best in March."]);
    team = apply(team, { type: "memory.drop", id: nova.id, note: null });
    expect("memory" in named(team, "Nova")).toBe(false);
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

  it("starts new agents on the device's default model: company team, sample company and templates (spec section 12)", () => {
    const flash = { provider: "deepseek", model: "deepseek-flash" } as const;
    const builtin = { provider: "anthropic", model: "claude-haiku-5-5", effort: "" };
    for (const op of [{ type: "team.start", people: true }, { type: "team.start", people: false }, { type: "team.sample" }] as const) {
      const plain = apply(emptyTeam(), op);
      expect(plain.members.every((m) => JSON.stringify(m.model) === JSON.stringify(builtin))).toBe(true);
      const team = apply(emptyTeam(), op, flash);
      const agents = team.members.filter((m) => m.kind === "agent");
      expect(agents).toHaveLength(5);
      expect(agents.every((m) => JSON.stringify(m.model) === JSON.stringify({ ...flash, effort: "" }))).toBe(true);
      // A human created with the team keeps the built-in value, and the default never reaches the team file as a setting.
      expect(team.members.filter((m) => m.kind === "human").every((m) => m.model.model === "claude-haiku-5-5")).toBe(true);
      expect(serializeTeam(team)).not.toContain("defaultModel");
      // Each agent has its own model object.
      expect(agents[0].model).not.toBe(agents[1].model);
    }
    // A default that cannot be used falls back to the built-in model.
    for (const bad of [{ provider: "nope", model: "x" }, { provider: "openai", model: "  " }, { provider: "openai" }, "openai", { provider: "openai", model: "x".repeat(201) }]) {
      expect(apply(emptyTeam(), { type: "team.start", people: false }, bad as never).members[0].model).toEqual(builtin);
    }
  });

  it("puts every AI agent on one model, resets effort and never touches a human", () => {
    let team = starterTeam();
    const you = named(team, "You");
    team = { ...team, members: team.members.map((m) => (m.name === "Nova" ? { ...m, model: { provider: "openai", model: "gpt-6.2-sol", effort: "", seed: 7 } as never } : m.name === "Quill" ? { ...m, enabled: false, model: { ...m.model, effort: "high" } } : m)) };
    const to = { provider: "openai", model: "gpt-6.2-sol" } as const;
    expect(agentsOffModel(team, to).map((m) => m.name)).toEqual(["Atlas", "Quill"]);

    const before = named(team, "Nova");
    const next = apply(team, { type: "members.model", model: to });
    expect(next.members.filter((m) => m.kind === "agent").map((m) => [m.name, m.model.provider, m.model.model, m.model.effort])).toEqual([["Atlas", "openai", "gpt-6.2-sol", ""], ["Nova", "openai", "gpt-6.2-sol", ""], ["Quill", "openai", "gpt-6.2-sol", ""]]);
    // The human, and the agent that was already on it, are the same objects; a switched-off agent still changes.
    expect(named(next, "You")).toBe(you);
    expect(named(next, "Nova")).toBe(before);
    expect((named(next, "Nova").model as never as { seed: number }).seed).toBe(7);
    expect([named(next, "Quill").enabled, named(next, "Atlas").soul, named(next, "Atlas").schedules]).toEqual([false, named(team, "Atlas").soul, named(team, "Atlas").schedules]);
    expect(agentsOffModel(next, to)).toEqual([]);
    expect(setAgentsModel(next, to)).toBe(next);
    expect(parseTeam(serializeTeam(next)).members).toHaveLength(4);

    // A typed id on a provider with no built-in choices is accepted; an unknown provider or an empty model changes nothing.
    expect(apply(team, { type: "members.model", model: { provider: "kimi", model: " kimi-k3 " } }).members.filter((m) => m.kind === "agent").every((m) => m.model.provider === "kimi" && m.model.model === "kimi-k3")).toBe(true);
    for (const bad of [{ provider: "nope", model: "x" }, { provider: "openai", model: "" }, null]) {
      expect(applyOp(team, { type: "members.model", model: bad as never })).toEqual({ ok: false, error: "Choose a provider and a model first." });
    }
    expect(apply(emptyTeam(), { type: "members.model", model: to }).members).toEqual([]);
  });
});
