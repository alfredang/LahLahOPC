// Former names and names in Chinese (spec section 51).
import { describe, expect, it } from "vitest";
import { addressed } from "../shared/workforce/channels";
import { applyOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { callNames, emptyTeam, findMember, newMember, parseTeam, serializeTeam } from "../shared/workforce/team";
import type { Team } from "../shared/workforce/types";

const ceo = newMember("human", { id: "ceo", name: "Sam" });
const atlas = newMember("agent", { id: "a1", name: "Atlas", role: "Chief of Staff", managerId: "ceo" });
const nova = newMember("agent", { id: "n1", name: "Nova", role: "Researcher", managerId: "a1" });
const team: Team = { ...emptyTeam(), members: [ceo, atlas, nova] };
const rename = (t: Team, id: string, name: string): Team => {
  const out = applyOp(t, { type: "member.save", member: { ...t.members.find((m) => m.id === id)!, name } });
  if (!out.ok) throw new Error(out.error);
  return out.team;
};

describe("former names", () => {
  const next = rename(rename(team, "a1", "承宇 Chengyu"), "n1", "启明 Qiming");
  const a = next.members.find((m) => m.id === "a1")!;

  it("keeps the old name when an agent is renamed", () => {
    expect(a.formerly).toEqual(["Atlas"]);
    expect(rename(next, "a1", "承宇 Chengyu").members.find((m) => m.id === "a1")!.formerly).toEqual(["Atlas"]);
    expect(rename(next, "a1", "Atlas").members.find((m) => m.id === "a1")!.formerly).toEqual(["承宇 Chengyu"]);
    expect(parseTeam(serializeTeam(next)).members.find((m) => m.id === "a1")!.formerly).toEqual(["Atlas"]);
    expect(serializeTeam(team)).not.toContain("formerly");
  });
  it("finds the agent by every name", () => {
    expect(callNames(a)).toEqual(["承宇 Chengyu", "承宇", "Chengyu", "Atlas"]);
    for (const name of ["承宇 Chengyu", "承宇", "chengyu", "ATLAS"]) expect(findMember(next.members, name)?.id).toBe("a1");
    expect(findMember(next.members, "")).toBeUndefined();
    const taker = newMember("agent", { id: "t1", name: "Atlas" });
    expect(findMember([...next.members, taker], "Atlas")?.id).toBe("t1");
  });
  it("hears a message that starts with any of them", () => {
    expect(addressed("Chengyu, what is on today?", next.members)).toMatchObject({ member: { id: "a1" }, text: "what is on today?" });
    expect(addressed("@Atlas hello", next.members)).toMatchObject({ member: { id: "a1" }, text: "hello" });
    expect(addressed("承宇，今天有什么？", next.members)).toMatchObject({ member: { id: "a1" }, text: "今天有什么？" });
  });
  it("tells the agent in its prompt", () => {
    expect(systemPrompt(next, a, new Date())).toContain("You are 承宇 Chengyu, Chief of Staff. You were called Atlas before; where a text uses that name, it means you.");
    expect(systemPrompt(next, a, new Date())).toContain("Your direct reports: 启明 Qiming (Researcher; formerly Nova)");
  });
});
