// What a person gives a member: responsibilities, and an agent's knowledge base.
import { afterEach, describe, expect, it } from "vitest";
import { Engine } from "../shared/workforce/engine";
import { KNOWLEDGE_MAX, KNOWLEDGE_TEXT_MAX, passages, searchKnowledge } from "../shared/workforce/knowledge";
import { applyOp } from "../shared/workforce/ops";
import { emptyTeam, newKnowledge, newMember, parseTeam, serializeTeam } from "../shared/workforce/team";
import { SAMPLES, sampleCompany } from "../shared/workforce/templates";
import type { Member, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Stub } from "./stub";

const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });
const saved = (team: Team, member: Member): Member => {
  const r = applyOp(team, { type: "member.save", member });
  if (!r.ok) throw new Error(r.error);
  return parseTeam(serializeTeam(r.team)).members.find((m) => m.id === member.id)!;
};

describe("in the team file", () => {
  it("both keys are left out when empty, kept when not, and only agents have a knowledge base", () => {
    const agent = newMember("agent", { name: "Nova" }), sam = newMember("human", { name: "Sam" }), team = { ...emptyTeam(), members: [agent, sam] };
    for (const m of [saved(team, { ...agent, responsibilities: " ", knowledge: [newKnowledge("Empty", " ")] }), saved(team, agent)]) expect(Object.keys(m)).not.toEqual(expect.arrayContaining(["responsibilities"]));
    const text = { ...newKnowledge("  Price\n list ", "Kite: S$20"), colour: "red" };
    const nova = saved(team, { ...agent, responsibilities: "- Prices", knowledge: [text, newKnowledge("", "Refunds within 14 days")] });
    expect(nova.responsibilities).toBe("- Prices");
    expect(nova.knowledge).toEqual([{ ...text, title: "Price list" }, expect.objectContaining({ title: "Refunds within 14 days" })]);
    const person = saved(team, { ...sam, responsibilities: "- The shop", knowledge: [text] });
    expect(person).toMatchObject({ responsibilities: "- The shop" });
    expect(person).not.toHaveProperty("knowledge");
  });
  it("keeps to 30 texts of 20,000 characters, and gives one without an id its own", () => {
    const agent = newMember("agent", { name: "Nova" });
    const raw = { ...emptyTeam(), members: [{ ...agent, knowledge: [{ title: "Long", text: "x".repeat(25_000) }, 7, ...Array.from({ length: 40 }, (_, i) => newKnowledge(`T${i}`, "y"))] }] };
    const { knowledge } = parseTeam(JSON.stringify(raw)).members[0];
    expect(knowledge).toHaveLength(KNOWLEDGE_MAX);
    expect(knowledge![0].text.length).toBeLessThanOrEqual(KNOWLEDGE_TEXT_MAX);
    expect(knowledge![0].id).toBeTruthy();
  });
  it("everyone in the sample companies has responsibilities", () => {
    for (const s of SAMPLES) expect(sampleCompany(emptyTeam(), s).members.filter((m) => !m.responsibilities)).toEqual([]);
  });
});

describe("the knowledge base", () => {
  const texts = [newKnowledge("Refund policy", `${"Our story. ".repeat(80)}\n\nRefunds are given within 14 days with a receipt.\n\n${"More story. ".repeat(80)}`), newKnowledge("Price list", "Kite S$20\nString S$4")];
  it("is searched by words and cut into short passages", () => {
    expect(passages(texts[0].text).every((p) => p.length <= 600 && p)).toBe(true);
    expect(passages("a".repeat(1300)).map((p) => p.length)).toEqual([600, 600, 100]);
    const [first] = searchKnowledge(texts, "How many days for refunds?");
    expect(first).toMatchObject({ title: "Refund policy", text: expect.stringContaining("within 14 days") });
    expect(searchKnowledge(texts, "STRING")).toEqual([{ title: "Price list", text: "Kite S$20\nString S$4" }]);
    expect(searchKnowledge(texts, "zebra")).toEqual([]);
    expect(searchKnowledge(texts, " ")).toEqual([]);
    expect(searchKnowledge([newKnowledge("Long", "kite ".repeat(3000))], "kite")).toHaveLength(5);
  });
  it("is offered as two tools to an agent that has one; the prompt has only the titles", async () => {
    const { team, atlas, nova } = trio();
    const calls = [toolCall("knowledge_read", { title: "price list" }), toolCall("knowledge_read", { title: "Nope" }), toolCall("knowledge_search", { query: "receipt" }), toolCall("knowledge_read", { title: "refund" }), toolCall("knowledge_search", { query: "zebra" }), say("Done.")];
    const stub = await serve((req) => ({ json: calls[toolMessages(req).length] }));
    stubs.push(stub);
    const host = fakeHost({ ...team, members: team.members.map((m) => (m.id === nova.id ? { ...m, knowledge: texts } : m)) }, stub.url);
    const run = await new Engine(host).start(nova.id, "Look", "task").done;
    expect(run.output).toBe("Done.");
    const answers = toolMessages(stub.seen.at(-1)!).map((m) => m.content);
    expect(answers[0]).toBe("Kite S$20\nString S$4");
    expect(answers[1]).toBe("No entry with that title. You have: Refund policy, Price list.");
    expect(answers[2]).toMatch(/^## Refund policy\n/);
    expect(answers.slice(3)).toEqual([texts[0].text, "Nothing in your knowledge base matches."]);
    expect(answers[2]).toContain("with a receipt");
    expect(systemOf(stub.seen[0])).toContain("- Refund policy\n- Price list");
    expect(systemOf(stub.seen[0])).not.toContain("S$20");
    const before = stub.seen.length;
    await new Engine(host).start(atlas.id, "Look", "task").done;
    expect(JSON.stringify(stub.seen[before].body.tools)).not.toContain("knowledge_");
  });
});
