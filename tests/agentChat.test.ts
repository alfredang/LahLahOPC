// Spec section 44: chat with one agent or with a team.
import { describe, expect, it } from "vitest";
import { chatMode, chatTargets, readTarget, SPEAK_WINDOWS, teamBoxHint, teamEmptyHint, teamLabel, teamTarget, voiceText } from "../shared/workforce/assistant";
import { emptyTeam, newMember } from "../shared/workforce/team";
import type { Member, Team } from "../shared/workforce/types";

const agent = (id: string, name: string): Member => newMember("agent", { id, name, model: { provider: "openai", model: "stub-model", effort: "" } });
const company = (): Team => ({
  ...emptyTeam(),
  coordinatorId: "atlas",
  members: [agent("atlas", "Atlas"), agent("nova", "Nova"), newMember("human", { id: "mei", name: "Mei" }), newMember("human", { id: "ravi", name: "Ravi" })],
  teams: [{ id: "marketing", name: "Marketing", memberIds: ["nova", "mei"], mode: "hub" }, { id: "baristas", name: "Baristas", memberIds: ["mei", "ravi"], mode: "kanban" }],
});

describe("spec section 44: chat with one agent or with a team", () => {
  it("test vector: the menu is the agents, the coordinator first, then the teams that have a lead", () => {
    const { agents, crews } = chatTargets(company());
    expect(agents.map((m) => m.name)).toEqual(["Atlas", "Nova"]);
    expect(crews.map(teamLabel)).toEqual(["Team: Everyone", "Team: Marketing"]);
    expect(crews.map((c) => c.lead?.name)).toEqual(["Atlas", "Nova"]);
    // A stopped agent is in neither part, and its team then has no lead.
    const stopped = { ...company(), members: company().members.map((m) => (m.id === "nova" ? { ...m, enabled: false } : m)) };
    expect([chatTargets(stopped).agents.map((m) => m.name), chatTargets(stopped).crews.map((c) => c.name)]).toEqual([["Atlas"], ["Everyone"]]);
  });

  it("test vector: the remembered choice reads back, and one that is gone falls back to the coordinator", () => {
    const team = company();
    const marketing = readTarget(team, "team:marketing");
    expect(marketing?.kind === "team" && [marketing.id, marketing.crew.name, marketing.member.name]).toEqual(["team:marketing", "Marketing", "Nova"]);
    const everyone = readTarget(team, teamTarget(""));
    expect(everyone?.kind === "team" && [everyone.id, everyone.crew.name, everyone.member.name]).toEqual(["team:", "Everyone", "Atlas"]);
    expect(readTarget(team, "nova")).toMatchObject({ kind: "agent", id: "nova" });
    for (const gone of ["team:gone", "team:baristas", "x-gone", "", null, undefined]) expect(readTarget(team, gone)).toMatchObject({ kind: "agent", id: "atlas" });
    expect(readTarget(emptyTeam(), "team:")).toBeNull();
  });

  it("a Kanban team is asked as hub and spoke, and the words name the team and its lead", () => {
    expect([chatMode("kanban"), chatMode("hub"), chatMode("a2a")]).toEqual(["hub", "hub", "a2a"]);
    const crew = chatTargets(company()).crews[1];
    expect(teamEmptyHint(crew)).toBe("Ask the Marketing team. Nova answers and can hand parts to the team.");
    expect(teamBoxHint(crew)).toBe("Ask the Marketing team.");
    expect(SPEAK_WINDOWS).toBe("Hold Alt+1 and speak with LahLah Voice, or press Windows + H for Windows voice typing. Your words are typed here.");
    expect([voiceText("idle"), voiceText("listening"), voiceText("working")]).toEqual(["", "LahLah Voice is listening. Press the microphone again when you have finished.", "LahLah Voice is writing what you said…"]);
  });
});
