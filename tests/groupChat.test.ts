// A group chat (spec section 60): the team it makes, and who said what when the answer is there.
import { describe, expect, it } from "vitest";
import { EARLIER } from "../shared/workforce/channels";
import { BUBBLE_MAX, GROUP_NAME, GROUP_TWO, answerTurns, assistantInput, bubbleText, chatTargets, groupChat, groupChatCheck, groupChatName, groupLead, readTurns, runsUnder, teamTarget, readTarget, workingLine, type ChatTurn } from "../shared/workforce/assistant";
import { applyOp } from "../shared/workforce/ops";
import { REVIEW, type Run } from "../shared/workforce/types";
import { trio } from "./stub";

const run = (id: string, memberId: string, more: Partial<Run> = {}): Run => ({ id, parentRunId: null, memberId, origin: "chat", input: "", output: "", status: "succeeded", error: "", steps: [], startedAt: "2026-12-31T02:00:00.000Z", endedAt: "2026-12-31T02:01:00.000Z", ...more });

describe("New group chat… (the vectors of spec section 60)", () => {
  it("names it", () => {
    expect(groupChatName([])).toBe("Group chat");
    expect(groupChatName(["Marketing"])).toBe("Group chat");
    expect(groupChatName(["Group chat", "group chat 2"])).toBe("Group chat 3");
    expect(groupChatName([" GROUP CHAT "])).toBe("Group chat 2");
  });
  it("the lead is the first one ticked until another is chosen", () => {
    expect(groupLead(["mia", "rafi"], "")).toBe("mia");
    expect(groupLead(["mia", "rafi"], "rafi")).toBe("rafi");
    expect(groupLead(["mia"], "rafi")).toBe("mia");
    expect(groupLead([], "rafi")).toBe("");
  });
  it("needs a name and two agents", () => {
    expect(groupChatCheck("Group chat", ["mia"])).toBe(GROUP_TWO);
    expect(groupChatCheck("   ", ["mia", "rafi"])).toBe(GROUP_NAME);
    expect(groupChatCheck("Group chat", ["mia", "rafi"])).toBeNull();
    expect(GROUP_TWO).toBe("Choose at least two agents.");
    expect(GROUP_NAME).toBe("Give the group chat a name.");
  });
  it("is a team of the CEO's own, hub and spoke, that the panel can open", () => {
    const { team, atlas, nova, quill } = trio();
    const record = groupChat("g1", " Launch chat ", [nova.id, quill.id], quill.id);
    expect(record).toEqual({ id: "g1", name: "Launch chat", memberIds: [nova.id, quill.id], leadId: quill.id, mode: "hub" });
    const saved = applyOp(team, { type: "teams.save", team: record });
    if (!saved.ok) throw new Error(saved.error);
    const crew = chatTargets(saved.team).crews.find((c) => c.id === "g1")!;
    expect(crew).toMatchObject({ name: "Launch chat", mode: "hub" });
    expect(crew.lead?.id).toBe(quill.id);
    expect(crew.members.map((m) => m.id)).toEqual([nova.id, quill.id]);
    expect(readTarget(saved.team, teamTarget("g1"))).toMatchObject({ kind: "team", member: { id: quill.id } });
    expect(groupChat("g2", "x", [atlas.id, nova.id], "gone").leadId).toBe(atlas.id);
  });
});

describe("who said what", () => {
  const names: Record<string, string> = { mia: "Mia", rafi: "Rafi", lin: "Lin", farah: "Farah" };
  const name = (id: string) => names[id] ?? "";
  const top = run("t", "mia", { output: " The plan. ", saved: ["kopi-kaki/plan.md"] });
  const rafi = run("r", "rafi", { parentRunId: "t", origin: "delegate", output: "Three ideas", startedAt: "2026-12-31T02:00:10.000Z" });
  const lin = run("l", "lin", { parentRunId: "t", origin: "delegate", status: "failed", error: "No key", startedAt: "2026-12-31T02:00:20.000Z" });
  const farah = run("f", "farah", { parentRunId: "r", origin: "delegate", output: "Checked", startedAt: "2026-12-31T02:00:15.000Z" });
  const review = run("v", "rafi", { parentRunId: "t", origin: REVIEW, output: "Saved a skill", startedAt: "2026-12-31T02:02:00.000Z" });
  const other = run("o", "lin", { parentRunId: "elsewhere", output: "Not of this chat" });
  // Newest first, as the app keeps them.
  const all = [review, lin, farah, rafi, other, top];
  it("every agent that answered a part is in the chat, then the lead with its name", () => {
    expect(runsUnder(all, top).map((r) => r.id)).toEqual(["r", "f", "l"]);
    expect(answerTurns(all, top, name)).toEqual([
      { owner: false, text: "Three ideas", memberId: "rafi", name: "Rafi", part: true },
      { owner: false, text: "Checked", memberId: "farah", name: "Farah", part: true },
      { owner: false, text: "The plan.", memberId: "mia", name: "Mia", files: ["kopi-kaki/plan.md"] },
    ]);
  });
  it("without hand-offs the answer has no name; a failed run is its error", () => {
    expect(answerTurns([top], top, name)).toEqual([{ owner: false, text: "The plan.", files: ["kopi-kaki/plan.md"] }]);
    expect(answerTurns([lin, top], top, name)).toEqual([{ owner: false, text: "The plan.", files: ["kopi-kaki/plan.md"] }]);
    expect(answerTurns(all, { ...top, status: "failed", error: "The model refused." }, name)).toEqual([{ owner: false, text: "The model refused.", failed: true, files: ["kopi-kaki/plan.md"] }]);
    expect(answerTurns([top], { ...top, output: " ", saved: undefined }, name)).toEqual([{ owner: false, text: "(No answer.)" }]);
    // Two that started in the same moment: the one that handed the part comes first.
    const same = [{ ...farah, startedAt: rafi.startedAt }, rafi, top];
    expect(runsUnder(same, top).map((r) => r.id)).toEqual(["r", "f"]);
  });
  it("a bubble shows 600 characters, then Show more", () => {
    expect(BUBBLE_MAX).toBe(600);
    expect(bubbleText("x".repeat(600), false)).toEqual({ text: "x".repeat(600), more: false });
    expect(bubbleText("x".repeat(601), false)).toEqual({ text: `${"x".repeat(600)}…`, more: true });
    expect(bubbleText("x".repeat(601), true)).toEqual({ text: "x".repeat(601), more: true });
  });
  it("the bubbles are kept with the chat and not sent again", () => {
    const turns: ChatTurn[] = [{ owner: true, text: "Plan the launch" }, ...answerTurns(all, top, name)];
    expect(readTurns(JSON.stringify(turns))).toEqual(turns);
    expect(readTurns(JSON.stringify([{ owner: true, text: "Hi", name: "Mia", part: true }, { owner: false, text: "Yes", name: 7, part: true }]))).toEqual([{ owner: true, text: "Hi" }, { owner: false, text: "Yes" }]);
    expect(assistantInput("And the price?", turns)).toBe(`And the price?${EARLIER}Owner: Plan the launch\n\nYou: The plan.`);
  });
  it("says who is working", () => {
    const going = { ...top, status: "running" as const, steps: [{ at: "", kind: "tool" as const, title: "Read brief.md", detail: "" }] };
    expect(workingLine([going], going, "Mia", name)).toBe("Read brief.md");
    expect(workingLine([{ ...top, status: "running", steps: [] }], { ...top, status: "running", steps: [] }, "Mia", name)).toBe("Mia is thinking…");
    expect(workingLine([{ ...rafi, status: "running" }, going], going, "Mia", name)).toBe("Rafi is working…");
    expect(workingLine([{ ...farah, status: "running" }, { ...rafi, status: "running" }, going], going, "Mia", name)).toBe("Farah is working…");
    expect(workingLine([rafi, going], going, "Mia", name)).toBe("Read brief.md");
    expect(workingLine([], undefined, "Mia", name)).toBe("Mia is thinking…");
  });
});
