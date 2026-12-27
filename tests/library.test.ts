import { describe, expect, it } from "vitest";
import { Engine } from "../shared/workforce/engine";
import { LIBRARY, SKILL_TEXT_MAX, readSkillFile, skillsOf } from "../shared/workforce/library";
import { SKILLS_INTRO, systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, newSkill, parseTeam, serializeTeam } from "../shared/workforce/team";
import type { Skill, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, toolCall, toolMessages } from "./stub";

const make = (name: string, source?: Skill["source"]): Skill => ({ ...newSkill(), name, description: `About ${name}`, instructions: `Do ${name}.`, ...(source ? { source } : {}) });
const withSkills = (skills: Skill[]): Team => ({ ...emptyTeam(), skills, members: [newMember("agent", { name: "Nova", role: "Researcher", model: { provider: "openai", model: "stub", effort: "" }, skillIds: skills.map((s) => s.id) })] });

describe("the skills library", () => {
  it("has 20 complete skills", () => {
    expect(LIBRARY.length).toBe(20);
    expect(new Set(LIBRARY.map((s) => s.name)).size).toBe(20);
    for (const s of LIBRARY) expect(s.description.length > 10 && s.description.length < 90 && /## Steps[^]*## What to give back[^]*## Avoid/.test(s.instructions), s.name).toBe(true);
  });

  it("lists library skills by name only when an agent has more than five, and never the user's own", () => {
    const five = withSkills([make("A", "library"), make("B", "library"), make("C", "imported"), make("D"), make("E")]);
    expect(skillsOf(five, five.members[0]).listed).toEqual([]);
    expect(systemPrompt(five, five.members[0], new Date())).not.toContain(SKILLS_INTRO);
    const six = withSkills([...five.skills, make("F")]);
    const prompt = systemPrompt(six, six.members[0], new Date());
    expect(prompt).toContain(`## Skill: F\nDo F.\n\n## Your skills\n${SKILLS_INTRO}\n- A: About A\n- B: About B\n- C: About C\n\n`);
    expect(prompt).not.toContain("Do A.");
  });

  it("an agent opens a listed skill with skill_read", async () => {
    const team = withSkills(["A", "B", "C", "D", "E", "F"].map((n) => make(n, "library")));
    const stub = await serve((req) => ({ json: [toolCall("skill_read", { name: "nope" }), toolCall("skill_read", { name: " b " }), say("Done.")][toolMessages(req).length] }));
    const run = await new Engine(fakeHost(team, stub.url)).start(team.members[0].id, "Work", "task").done;
    expect(run.status).toBe("succeeded");
    expect(toolMessages(stub.seen.at(-1)!).map((m: any) => m.content)).toEqual(["No skill with that name. You have: A, B, C, D, E, F.", "Do B."]);
    await stub.close();
  });

  it("keeps source in the team file, and drops one it does not know", () => {
    const team = withSkills([make("A", "library"), make("B", "imported"), make("C"), { ...make("D"), source: "shop" as never }]);
    expect(parseTeam(serializeTeam(team)).skills.map((s) => s.source)).toEqual(["library", "imported", undefined, undefined]);
    expect(serializeTeam(parseTeam(serializeTeam(team))).match(/"source"/g)?.length).toBe(2);
  });
});

describe("reading a SKILL.md", () => {
  it("takes name and description from the frontmatter, quoted, plain or folded", () => {
    expect(readSkillFile('\uFEFF---\r\nname: "kite: care"\r\ndescription: >-\r\n  Look after\r\n  a kite\r\nmetadata:\r\n  tags: [x]\r\n---\r\n\r\n# Care\r\nDry it.\r\n', "folder")).toEqual({ name: "kite: care", description: "Look after a kite", instructions: "# Care\nDry it." });
    expect(readSkillFile("Just text.", "my-skill")).toEqual({ name: "my-skill", description: "", instructions: "Just text." });
  });
  it("refuses an empty or an oversized one", () => {
    expect(() => readSkillFile("---\nname: x\n---\n", "x")).toThrow("no instructions");
    expect(() => readSkillFile("a".repeat(SKILL_TEXT_MAX + 1), "x")).toThrow("too long");
  });
});
