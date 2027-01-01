// Teams (spec section 18): the test vectors, then the engine and the board of one team.
import { afterEach, describe, expect, it } from "vitest";
import { Dispatcher } from "../shared/workforce/dispatcher";
import { Engine } from "../shared/workforce/engine";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { COLLABORATION, TEAM_COLLABORATION } from "../shared/workforce/prompt";
import { addCard, deleteMember, emptyTeam, newCard, newMember, parseTeam, serializeTeam } from "../shared/workforce/team";
import { EVERYONE, allCrews, crewById, routeTask } from "../shared/workforce/teams";
import { SAMPLES, sampleCompany } from "../shared/workforce/templates";
import type { Member, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, type Seen, type Stub } from "./stub";

const stubs: Stub[] = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map((s) => s.close())); });
const provider = async (handler: Parameters<typeof serve>[0]) => {
  const s = await serve(handler);
  stubs.push(s);
  return s;
};
const agent = (id: string, managerId: string | null, department?: string): Member =>
  newMember("agent", { id, name: id[0].toUpperCase() + id.slice(1), managerId, model: { provider: "openai", model: "stub-model", effort: "" }, ...(department ? { department } : {}) });
const human = (id: string, managerId: string | null, department?: string): Member => ({ ...agent(id, managerId, department), kind: "human" });
const chart = (...members: Member[]): Team => ({ ...emptyTeam(), members });
const company = () => chart(human("ceo", null, "Management"), agent("mia", "ceo", "Marketing"), agent("leo", "mia"), agent("finn", "ceo", "Finance"));
const listed = (team: Team) => allCrews(team).map((c) => [c.id, c.name, c.members.map((m) => m.id).join(" "), c.lead?.id ?? null]);
const apply = (team: Team, op: TeamOp): Team => {
  const r = applyOp(team, op);
  if (!r.ok) throw new Error(r.error);
  return r.team;
};
const toolNamed = (req: Seen, name: string) => req.body.tools.find((t: any) => t.function.name === name)?.function;

describe("which teams there are", () => {
  it("is one per department, which reports inherit and the CEO does not pass down", () => {
    expect(listed(company())).toEqual([["", "Everyone", "ceo mia leo finn", "mia"], ["dept:marketing", "Marketing", "mia leo", "mia"], ["dept:finance", "Finance", "finn", "finn"]]);
    // Upper and lower case and spaces count as the same, and the CEO joins a department that is not only its own.
    const t = chart(human("ceo", null, "marketing"), agent("mia", "ceo", " Marketing "), human("ann", "ceo", "MARKETING"));
    expect(listed(t)[1]).toEqual(["dept:marketing", "Marketing", "ceo mia ann", "mia"]);
  });
  it("is each branch under the CEO without departments, but not one agent alone, nor people alone", () => {
    const t = chart(human("ceo", null), agent("atlas", "ceo"), agent("muse", "atlas"), agent("sage", "atlas"), agent("nova", "ceo"), human("bo", "ceo"), human("cy", "bo"));
    expect(listed(t).slice(1)).toEqual([["branch:atlas", "Atlas's team", "atlas muse sage", "atlas"]]);
    // With AI agents only there is no CEO; the one branch is the whole company, so it is not listed twice.
    expect(listed(chart(agent("atlas", null), agent("muse", "atlas"))).length).toBe(1);
  });
  it("puts a person's own teams last, in the order made; one that is gone is Everyone", () => {
    let t = apply(company(), { type: "teams.save", team: { id: "t1", name: "  Launch   crew ", memberIds: ["finn", "ceo", "nobody"], mode: "a2a" } });
    expect(listed(t).at(-1)).toEqual(["t1", "Launch crew", "ceo finn", "finn"]);
    expect(applyOp(t, { type: "teams.save", team: { id: "t2", name: "marketing", memberIds: ["finn"], mode: "hub" } })).toMatchObject({ ok: false, error: "There is already a team called marketing." });
    expect(applyOp(t, { type: "teams.save", team: { id: "t2", name: "Empty", memberIds: [], mode: "hub" } })).toMatchObject({ ok: false });
    t = addCard(t, newCard({ title: "Book a hall", teamId: "t1" }));
    t = apply(apply(t, { type: "teams.delete", id: "t1" }), { type: "teams.delete", id: "dept:marketing" });
    expect(t.cards[0].teamId).toBe("t1");
    expect(crewById(t, "t1").id).toBe(EVERYONE);
    expect(allCrews(t).map((c) => c.name)).toEqual(["Everyone", "Marketing", "Finance"]);
    expect("teams" in t).toBe(false);
  });
  it("are led by the agent chosen, else by the highest enabled one", () => {
    let t = apply(company(), { type: "teams.set", id: "dept:marketing", patch: { leadId: "leo" } });
    expect(crewById(t, "dept:marketing").lead?.id).toBe("leo");
    expect(applyOp(t, { type: "teams.set", id: "dept:marketing", patch: { leadId: "finn" } })).toMatchObject({ ok: false });
    t = { ...t, members: t.members.map((m) => (m.id === "leo" ? { ...m, enabled: false } : m)) };
    expect(crewById(t, "dept:marketing").lead?.id).toBe("mia");
    expect(crewById(deleteMember(t, "leo"), "dept:marketing")).toMatchObject({ lead: { id: "mia" } });
    expect(deleteMember(t, "leo").teams![0]).not.toHaveProperty("leadId");
  });
});

describe("what is stored", () => {
  it("is only the choice for a team of the chart; the company's structure is its own", () => {
    const t = apply(company(), { type: "teams.set", id: "dept:marketing", patch: { mode: "a2a" } });
    const file = JSON.parse(serializeTeam(t));
    expect(JSON.stringify(file.teams)).toBe('[{"id":"dept:marketing","name":"Marketing","memberIds":[],"mode":"a2a"}]');
    expect(file.mode).toBe("hub");
    expect(crewById(parseTeam(serializeTeam(t)), "dept:marketing").mode).toBe("a2a");
    expect(apply(t, { type: "teams.set", id: EVERYONE, patch: { mode: "kanban", leadId: "finn" } })).toMatchObject({ mode: "kanban", coordinatorId: "finn" });
  });
  it("leaves empty fields out, and keeps what it does not know", () => {
    const text = serializeTeam(addCard(company(), newCard({ title: "A" })));
    expect(text).not.toContain('"teams"');
    expect(text).not.toContain('"teamId"');
    expect(JSON.parse(text).members[2]).not.toHaveProperty("department");
    const raw = { ...JSON.parse(text), teams: [{ id: "dept:gone", name: "Gone", mode: "kanban", colour: "red" }, { id: "", name: "No id" }, { id: "x" }, 7] };
    const back = JSON.parse(serializeTeam(parseTeam(JSON.stringify(raw))));
    expect(back.teams).toEqual([{ id: "dept:gone", name: "Gone", memberIds: [], mode: "kanban", colour: "red" }]);
    expect(allCrews(parseTeam(JSON.stringify(raw)))).toHaveLength(3);
  });
  it("opens a company from before there were teams, and saves it with nothing lost", () => {
    const old = { ...JSON.parse(serializeTeam(chart(human("ceo", null), agent("atlas", "ceo"), agent("muse", "atlas"), agent("nova", "ceo")))), mode: "a2a", coordinatorId: "nova", groups: [{ id: "g", name: "Leads", kind: "agent" }], future: { a: 1 } };
    old.members[1] = { ...old.members[1], groupId: "g", colour: "red" };
    old.cards = [{ ...newCard({ title: "Book a hall", assigneeId: "muse" }), extra: [1] }];
    const t = parseTeam(JSON.stringify(old));
    expect(JSON.parse(serializeTeam(t))).toEqual(old);
    // Everyone keeps the structure and lead the company had, and its cards; the branches are teams at once.
    expect(allCrews(t).map((c) => [c.name, c.mode, c.lead?.id])).toEqual([["Everyone", "a2a", "nova"], ["Atlas's team", "hub", "atlas"]]);
    expect(crewById(t, t.cards[0].teamId).id).toBe(EVERYONE);
  });
  it("saves a member's department tidily", () => {
    const t = company(), leo = t.members[2];
    expect(apply(t, { type: "member.save", member: { ...leo, department: "  Social  media " } }).members[2].department).toBe("Social media");
    expect(apply(t, { type: "member.save", member: { ...t.members[1], department: " " } }).members[1]).not.toHaveProperty("department");
  });
  it("gives both sample companies their departments, and Drama Mama the one team of its own", () => {
    const names = SAMPLES.map((s) => allCrews(sampleCompany({ ...emptyTeam(), teams: [{ id: "old", name: "Old", memberIds: [], mode: "hub" }] }, s)).map((c) => `${c.name}: ${c.members.map((m) => m.name).join(", ")}`).slice(1));
    expect(names[0]).toEqual(["Social media marketing: Sasha, Rafi, Lin, Farah, Ivy, Pixel", "Video production: Paco, Vik, Sam, Vera, Remy, Hui Min", "Business development: Bella, Cory, Poppy, Cara, Faizal", "Kopi Social Team: Sasha, Rafi, Lin, Farah, Ivy, Pixel"]);
    expect(names[1]).toEqual(["Production: Ah Huat, Ah Ming, Ah Ling, Ah Wei", "Commercial: Ah Fatt, Ah Chai, Ah Kiat, Ah Bao", "Creative: Ah Lian, Ah Beng, Ah Mei, Ah Seng", "Quality: Ah Hua, Ah Zhen, Ah An", "Episode crew: Ah Ming, Ah Ling, Ah Wei, Ah Beng, Ah Seng, Ah Zhen"]);
  });
});

describe("a task for one team", () => {
  it("in hub goes to the lead, who reaches the whole team and no one else; the parts stay with the team", async () => {
    const team = company();
    team.members.push(human("ann", "ceo", "Marketing"));
    const stub = await provider((req) => {
      if (systemOf(req).startsWith("You are Leo")) return { json: say("Written.") };
      const done = toolMessages(req).length;
      return { json: done === 0 ? toolCall("delegate_task", { to: "Finn", task: "Count" }) : done === 1 ? toolCall("delegate_task", { to: "Leo", task: "Write it" }) : say("All done.") };
    });
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start("mia", "Launch", "task", { teamId: "dept:marketing" }).done;
    expect(run).toMatchObject({ status: "succeeded", output: "All done.", teamId: "dept:marketing" });
    expect(run.steps[0].detail).toContain('No member called "Finn". You can reach: Leo, Ann.');
    expect(host.runs.find((r) => r.parentRunId === run.id)).toMatchObject({ memberId: "leo", teamId: "dept:marketing" });
    const first = stub.seen[0];
    expect(toolNamed(first, "delegate_task").description).toContain("You can reach: Leo, Ann.");
    expect(toolNamed(first, "delegate_task").description).not.toContain("Finn");
    expect(systemOf(first)).toContain("\nThis task is for the Marketing team: Mia, Leo, Ann [human]. Mia leads it.");
    expect(systemOf(first)).toContain(TEAM_COLLABORATION.hub);
    expect(toolNamed(stub.seen.find((r) => systemOf(r).startsWith("You are Leo"))!, "delegate_task")).toBeUndefined();
  });
  it("given to one agent alone reaches no one, and its board tool can assign to no one else", async () => {
    const team = { ...company(), mode: "a2a" as const };
    team.members[1] = { ...team.members[1], builtinTools: ["board"] };
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("Done.") : toolCall("board_add", { title: "Write", assignee: "Leo" }) }));
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start("mia", "Launch", "task", { direct: true, alone: true }).done;
    expect(run).toMatchObject({ status: "succeeded", output: "Done.", direct: true });
    expect(run.steps[0].detail).toContain('No member called "Leo". You can reach: Mia.');
    expect(host.current.cards).toEqual([]);
    expect(toolNamed(stub.seen[0], "delegate_task") ?? toolNamed(stub.seen[0], "send_message")).toBeUndefined();
    expect(systemOf(stub.seen[0])).toContain(COLLABORATION.hubAlone);
  });
  it("can have a structure of its own, and A2A stays inside the team", async () => {
    const stub = await provider(() => ({ json: say("Hi.") }));
    const team = company();
    await new Engine(fakeHost(team, stub.url)).start("leo", "Talk", "task", { teamId: "dept:marketing", mode: "a2a" }).done;
    expect(toolNamed(stub.seen[0], "send_message").description).toContain("You can reach: Mia.");
    expect(toolNamed(stub.seen[0], "delegate_task")).toBeUndefined();
    expect(systemOf(stub.seen[0])).toContain(TEAM_COLLABORATION.a2a);
    expect(routeTask(team, { teamId: "dept:marketing", mode: "a2a", memberId: "leo" })).toMatchObject({ board: false, to: { id: "leo" } });
    expect(routeTask(team, { teamId: "dept:marketing", mode: "a2a", memberId: "finn" })).toMatchObject({ board: false, to: { id: "mia" } });
    expect(routeTask(team, { teamId: "dept:marketing", mode: "kanban" })).toMatchObject({ board: true, to: null });
  });
  it("without an AI agent is a card for its first person", async () => {
    let t = chart(human("ceo", null), human("cy", "bo", "Shop"), human("bo", "ceo", "Shop"), agent("mia", "ceo", "Marketing"));
    expect(routeTask(t, { teamId: "dept:shop", mode: "a2a" })).toMatchObject({ board: true, to: { id: "bo" }, problem: null });
    // One in triage, for example after its only agent left, goes to that person without a model call.
    t = addCard(t, newCard({ title: "Open early", teamId: "dept:shop" }));
    const host = fakeHost(t, "http://127.0.0.1:9");
    await Promise.all(new Dispatcher(host, new Engine(host)).tick());
    expect(host.current.cards[0]).toMatchObject({ status: "todo", assigneeId: "bo" });
    expect(host.runs).toHaveLength(0);
  });
  it("on the board is assigned by the team's lead, inside the team, whatever the company's structure", async () => {
    let t = company();
    t = addCard(t, newCard({ title: "For everyone" }));
    t = addCard(t, newCard({ title: "Draft a post", teamId: "dept:marketing" }));
    const card = t.cards[1].id.slice(0, 8);
    const stub = await provider((req) => {
      if (systemOf(req).startsWith("You are Leo")) return { json: toolMessages(req).length ? say("Posted.") : toolCall("board_add", { title: "Check the numbers" }) };
      const done = toolMessages(req).length;
      return { json: [toolCall("board_list", {}), toolCall("board_update", { card, assignee: "Finn" }), toolCall("board_update", { card, assignee: "Leo" })][done] ?? say("Assigned.") };
    });
    const host = fakeHost(t, stub.url), dispatcher = new Dispatcher(host, new Engine(host));
    await Promise.all(dispatcher.tick());
    const triage = host.runs[0];
    expect(triage).toMatchObject({ memberId: "mia", origin: "card", teamId: "dept:marketing" });
    expect(triage.steps[0].detail).toContain("Draft a post");
    expect(triage.steps[0].detail).not.toContain("For everyone");
    expect(triage.steps[1].detail).toContain('No member called "Finn"');
    expect(host.current.cards[1]).toMatchObject({ assigneeId: "leo", status: "todo" });
    await dispatcher.tick()[0];
    expect(host.current.cards.find((c) => c.title === "Draft a post")).toMatchObject({ status: "review", result: "Posted." });
    expect(host.current.cards.find((c) => c.title === "Check the numbers")).toMatchObject({ teamId: "dept:marketing" });
    // The company is in hub, so its own card waits, unless it was put on the board for this task alone.
    expect(host.current.cards.find((c) => c.title === "For everyone")!.status).toBe("triage");
  });
  it("for the whole company can use the board once, with the cards it is split into", async () => {
    const t = addCard(company(), newCard({ title: "Plan the fair" })), kept = new Set([t.cards[0].id]);
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("Split.") : toolCall("board_add", { title: "Book a stand", assignee: "Finn" }) }));
    const host = fakeHost(t, stub.url, { onBoard: (id) => kept.has(id), keepOnBoard: (id) => void kept.add(id) });
    const dispatcher = new Dispatcher(host, new Engine(host));
    await Promise.all(dispatcher.tick());
    expect(host.current.cards[1]).toMatchObject({ title: "Book a stand", assigneeId: "finn" });
    expect(kept.has(host.current.cards[1].id)).toBe(true);
    await Promise.all(dispatcher.tick());
    expect(host.runs.some((r) => r.memberId === "finn" && r.origin === "card" && !r.teamId)).toBe(true);
  });
});
