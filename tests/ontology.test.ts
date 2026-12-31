// Spec section 26: the Company Ontology.
import { afterEach, describe, expect, it } from "vitest";
import { Engine } from "../shared/workforce/engine";
import { ONTOLOGY_MAX, STARTERS, fileOfPage, isHeading, isMarkdown, ontologyText, pageSummary, readPage, searchPages, startersLeft, titleOfFile } from "../shared/workforce/ontology";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Team } from "../shared/workforce/types";
import { fakeHost, say, serve, toolCall, toolMessages, type Stub } from "./stub";

const sam = newMember("human", { name: "Sam", role: "Owner" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: sam.id, model: { provider: "openai", model: "stub-model", effort: "" } });
const base = (): Team => ({ ...emptyTeam(), company: { name: "Kite Works", mission: "Kites for every school." }, members: [sam, atlas] });
const apply = (team: Team, ...ops: TeamOp[]): Team => ops.reduce((t, op) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; }, team);
const CUSTOMERS = "# Customers\n\nCafes and offices in the east.\n";
const withPages = () => apply(base(), { type: "ontology.save", page: { id: "p1", title: "Customers", text: CUSTOMERS } }, { type: "ontology.save", page: { id: "p2", title: " Refund   policy ", text: "## Refunds\n\nWe refund within 14 days of delivery.\n\n## Complaints\n\nA person answers every complaint." } });
const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });
const toolsOf = (req: { body: any }) => (req.body.tools ?? []).map((t: any) => t.function?.name ?? t.name);

describe("spec section 26: the Company Ontology", () => {
  it("test vector: a team file without ontology is written exactly as before, and its agents have neither tool", async () => {
    const text = serializeTeam(base());
    expect(text).not.toContain("ontology");
    expect(serializeTeam(readTeam({ ...JSON.parse(text), ontology: [] }))).toBe(text);
    expect(systemPrompt(base(), atlas, new Date())).not.toContain("ontology");
    const stub = await serve(() => ({ json: say("Done.") }));
    stubs.push(stub);
    await new Engine(fakeHost(base(), stub.url)).start(atlas.id, "Hello", "task", {}).done;
    expect(toolsOf(stub.seen[0]).filter((n: string) => n.startsWith("ontology"))).toEqual([]);
  });

  it("test vector: a page Customers is listed as `- Customers: Cafes and offices in the east.`", () => {
    const team = withPages();
    expect(ontologyText(team)).toBe("## Company ontology\nThe company in pages. Open one with ontology_read, or look through all of them with ontology_search, when the task touches it.\n- Customers: Cafes and offices in the east.\n- Refund policy: We refund within 14 days of delivery.");
    const prompt = systemPrompt(team, atlas, new Date());
    expect(prompt).toContain(ontologyText(team));
    // After the company part, before memory.
    expect(prompt.indexOf("Company mission:")).toBeLessThan(prompt.indexOf("## Company ontology"));
    expect(prompt.indexOf("## Company ontology")).toBeLessThan(prompt.indexOf("## Your team"));
    expect(pageSummary("# Only\n\n## Headings\n")).toBe("");
    expect(ontologyText(apply(base(), { type: "ontology.save", page: { id: "p", title: "Glossary", text: "# Glossary\n" } }))).toMatch(/\n- Glossary$/);
    // A line in capitals is a heading as well; a list line never is.
    expect(pageSummary("1. ALWAYS\n\nAsk first.")).toBe("Ask first.");
    expect(pageSummary("- WSQ")).toBe("- WSQ");
    expect([isHeading("WHO THEY ARE"), isHeading("## Who"), isHeading("Who they are"), isHeading("2026"), isHeading("")]).toEqual([true, true, false, false, false]);
    expect([isMarkdown("Text.\n\n## Head\n"), isMarkdown("A **bold** word"), isMarkdown("| a | b |\n|---|---|"), isMarkdown("Text.\n\nHEAD\n\n- a\n    b: #1 | 2")]).toEqual([true, true, true, false]);
    expect(pageSummary(`# T\n\n${"a".repeat(200)}`).length).toBe(120);
  });

  it("test vector: ontology_read with `customer` returns that page, and with `nothing` answers with the titles", async () => {
    const team = withPages(), pages = team.ontology!;
    expect(readPage(pages, "customer")).toEqual({ ok: true, text: "# Customers\n\nCafes and offices in the east." });
    expect(readPage(pages, "REFUND POLICY").ok).toBe(true);
    expect(readPage(pages, "nothing")).toEqual({ ok: false, text: "No page with that title. The pages are: Customers, Refund policy." });
    expect(searchPages(pages, "refund days")).toMatch(/^## Refund policy\n/);
    expect(searchPages(pages, "zebra")).toBe("Nothing in the company ontology matches.");
    // Through the engine: every agent has both tools, and neither writes.
    const stub = await serve((_req, n) => ({ json: n === 1 ? toolCall("ontology_read", { title: "customer" }) : n === 2 ? toolCall("ontology_search", { query: "complaint" }) : say("Done.") }));
    stubs.push(stub);
    await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Who are our customers?", "task", {}).done;
    expect(toolsOf(stub.seen[0])).toEqual(expect.arrayContaining(["ontology_read", "ontology_search"]));
    expect(toolsOf(stub.seen[0]).filter((n: string) => /ontology/.test(n))).toEqual(["ontology_read", "ontology_search"]);
    const answers = toolMessages(stub.seen[2]).map((m: any) => m.content);
    expect(answers[0]).toContain("Cafes and offices in the east.");
    expect(answers[1]).toContain("A person answers every complaint.");
  });

  it("pages are added, changed and deleted by the CEO, with unique titles and the limits of the spec", () => {
    let team = withPages();
    expect(team.ontology!.map((p) => p.title)).toEqual(["Customers", "Refund policy"]);
    expect(Date.parse(team.ontology![0].updatedAt)).not.toBeNaN();
    expect(applyOp(team, { type: "ontology.save", page: { id: "p3", title: "customers", text: "" } })).toEqual({ ok: false, error: "A page with that title is already there." });
    expect(applyOp(team, { type: "ontology.save", page: { id: "p3", title: " ", text: "x" } })).toEqual({ ok: false, error: "Give the page a title." });
    expect(applyOp(team, { type: "ontology.save", page: { id: "p3", title: "Long", text: "x".repeat(20_001) } }).ok).toBe(false);
    team = apply(team, { type: "ontology.save", page: { id: "p1", title: "Our customers", text: "Schools." } });
    expect(team.ontology![0]).toMatchObject({ id: "p1", title: "Our customers", text: "Schools." });
    expect(apply(team, { type: "ontology.save", page: { id: "p9", title: "t".repeat(100), text: "" } }).ontology![2].title.length).toBe(80);
    expect(serializeTeam(parseTeam(serializeTeam(team)))).toBe(serializeTeam(team));
    // Read from a file: a second page with a title that is there, and one without a title, are skipped.
    const read = readTeam({ ...JSON.parse(serializeTeam(team)), ontology: [...team.ontology!, { id: "x", title: "OUR CUSTOMERS", text: "" }, { id: "y", text: "No title" }, { id: "z", title: "Kept", text: 5, colour: "red" }] });
    expect(read.ontology!.map((p) => [p.title, p.text])).toEqual([["Our customers", "Schools."], ["Refund policy", team.ontology![1].text], ["Kept", ""]]);
    let many = base();
    for (let i = 0; i < ONTOLOGY_MAX; i++) many = apply(many, { type: "ontology.save", page: { id: `p${i}`, title: `Page ${i}`, text: "" } });
    expect(applyOp(many, { type: "ontology.save", page: { id: "more", title: "One more", text: "" } }).ok).toBe(false);
    team = apply(team, { type: "ontology.delete", id: "p1" }, { type: "ontology.delete", id: "p2" });
    expect("ontology" in team).toBe(false);
  });

  it("test vector: ten default pages, without those that are there already, and files become pages by their names", () => {
    expect(startersLeft([]).map((s) => s.title)).toEqual(["Business", "Customers", "Suppliers", "Products and Services", "Processes", "Rules", "Policies", "Systems", "People and Roles", "Glossary"]);
    expect(STARTERS.at(-1)!.text).toBe("The words and short forms used here.\n\nWORDS WE USE\n\nSHORT FORMS\n\n");
    for (const s of STARTERS) expect(s.about.length).toBeGreaterThan(10);
    for (const s of STARTERS) expect([s.text.startsWith(`${s.about}.\n\n`), pageSummary(s.text), isMarkdown(s.text)]).toEqual([true, `${s.about}.`, false]);
    expect(startersLeft(withPages().ontology!).map((s) => s.title)).not.toContain("Customers");
    expect(startersLeft(withPages().ontology!).length).toBe(9);
    expect(titleOfFile("/somewhere/Price list.md")).toBe("Price list");
    expect(titleOfFile("Price list.txt")).toBe("Price list");
    expect(titleOfFile("C:\\docs\\Policies.MD")).toBe("Policies");
    expect(fileOfPage("Costs: 2026/27?")).toBe("Costs 2026 27.txt");
  });
});
