// The checked operations the window sends to change the team (shared/workforce/ops.ts).
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { emptyData } from "../shared/planner";
import { agentsOffModel, clearedTeam, emptyTeam, isNewTeam, groupOf, newCard, newConnector, newMember, newSchedule, newSkill, parseTeam, serializeTeam, setAgentsModel, starterTeam } from "../shared/workforce/team";
import { SAMPLES, sampleInfo, samplePlanner, sampleRuns, withoutSampleItems } from "../shared/workforce/templates";
import { updateEntries } from "../shared/workforce/update";
import { layoutOf } from "../shared/workforce/steps";
import { allCrews } from "../shared/workforce/teams";
import { flowChart, flowSummary, jobRuns, jobSteps } from "../shared/workforce/workflow";
import { goalsWaiting } from "../shared/workforce/goalLoop";
import type { Team } from "../shared/workforce/types";

const apply = (team: Team, op: Parameters<typeof applyOp>[1], deviceDefault: Parameters<typeof applyOp>[2] = null) => {
  const r = applyOp(team, op, deviceDefault);
  if (!r.ok) throw new Error(r.error);
  return r.team;
};
const named = (team: Team, name: string) => team.members.find((m) => m.name === name)!;

describe("team operations", () => {
  it("offers a company team only when there are no members, always with a person at the top (spec section 16)", () => {
    const team = apply(emptyTeam(), { type: "team.start" });
    expect(team.members.map((m) => [m.name, m.kind, m.role])).toEqual([["You", "human", "CEO"], ["Atlas", "agent", "Chief of Staff"], ["Oracle", "agent", "Strategy Advisor"], ["Nova", "agent", "Market Researcher"], ["Forge", "agent", "Product Developer"], ["Echo", "agent", "Customer Service Lead"]]);
    expect(named(team, "Atlas").managerId).toBe(named(team, "You").id);
    expect(applyOp(team, { type: "team.start" })).toMatchObject({ ok: false });
    // "AI agents only" is no longer offered: an old request for it still gives the team with a CEO.
    const old = apply(emptyTeam(), { type: "team.start", people: false } as never);
    expect([old.members.length, old.members[0].kind, named(old, "Atlas").managerId, old.coordinatorId]).toEqual([6, "human", old.members[0].id, named(old, "Atlas").id]);
    expect(old.members.slice(1).every((m) => m.kind === "agent" && m.soul && m.systemPrompt)).toBe(true);
    expect(old.members.slice(2).every((m) => m.managerId === named(old, "Atlas").id)).toBe(true);
  });

  it("loads a sample company, and sample planner items into an empty planner only (spec section 14)", () => {
    const team = apply(emptyTeam(), { type: "team.sample", sample: "kopi-kakis" });
    expect([team.members.length, team.skills.length, team.connectors.length, team.cards.length, team.company.name]).toEqual([19, 4, 2, 8, "Kopi Kaki Co."]);
    expect([team.company.about, team.company.vision, team.company.mission].every((t) => t && t.length > 40)).toBe(true);
    const managers = (t: Team) => t.members.map((m) => `${m.name}>${t.members.find((x) => x.id === m.managerId)?.name ?? "-"}`).join(" ");
    expect(managers(team)).toBe("You>- Mia>You Sasha>Mia Rafi>Sasha Lin>Sasha Farah>Sasha Ivy>Sasha Pixel>Sasha Paco>Mia Vik>Paco Sam>Paco Vera>Paco Remy>Paco Bella>Mia Cory>Bella Poppy>Bella Cara>Bella Hui Min>You Faizal>You");
    expect(team.members.filter((m) => m.kind === "human").map((m) => m.name)).toEqual(["You", "Hui Min", "Faizal"]);
    // The two baristas report to the CEO, and each works in a team.
    expect(["Hui Min", "Faizal"].map((n) => [named(team, n).role, named(team, n).department])).toEqual([["Head Barista", "Video production"], ["Pop-up Barista", "Business development"]]);
    expect(team.coordinatorId).toBe(named(team, "Mia").id);
    expect(named(team, "Mia").schedules.map((s) => [s.name, s.enabled, s.kind, s.time])).toEqual([["Morning brief", false, "daily", "08:00"]]);
    expect([named(team, "Rafi").connectorIds, named(team, "Ivy").skillIds]).toEqual([[team.connectors[0].id], [team.skills[0].id]]);
    expect(named(team, "Ivy").memory).toHaveLength(1);
    expect(team.cards.slice(0, 3).map((c) => [c.status, c.createdBy, team.members.find((m) => m.id === c.assigneeId)!.name])).toEqual([["done", "admin", "Vik"], ["done", "admin", "Sam"], ["review", "admin", "Vera"]]);
    expect(parseTeam(serializeTeam(team)).members).toHaveLength(19);

    // Another sample only takes the place of a team when that is asked for.
    expect(applyOp(team, { type: "team.sample", sample: "drama-mama" })).toMatchObject({ ok: false });
    expect(applyOp(emptyTeam(), { type: "team.sample", sample: "nope" })).toMatchObject({ ok: false });
    const drama = apply(team, { type: "team.sample", sample: "drama-mama", replace: true });
    expect([drama.members.length, drama.skills.length, drama.connectors.length, drama.cards.length, drama.company.name]).toEqual([17, 4, 2, 8, "Drama Mama"]);
    expect(managers(drama)).toBe("You>- Ah Long>You Ah Huat>Ah Long Ah Fatt>Ah Long Ah Lian>Ah Long Ah Hua>Ah Long Ah Ming>Ah Huat Ah Ling>Ah Huat Ah Wei>Ah Huat Ah Chai>Ah Fatt Ah Kiat>Ah Fatt Ah Bao>Ah Fatt Ah Beng>Ah Lian Ah Mei>Ah Lian Ah Seng>Ah Lian Ah Zhen>Ah Hua Ah An>Ah Hua");
    for (const t of [team, drama]) expect(t.members.every((m) => m.kind === "human" || (m.soul && m.systemPrompt && m.model.model === "claude-haiku-5-5"))).toBe(true);

    const now = new Date(2026, 11, 26, 15, 0).getTime();
    // A sample makes projects, not lists: its tasks belong to the projects of the team (spec sections 36 and 37).
    const filled = samplePlanner(emptyData(), now, sampleInfo("kopi-kakis"), team);
    expect(filled.lists).toEqual([]);
    expect(filled.items).toHaveLength(36);
    const project = (id?: string) => team.projects!.find((p) => p.id === id)?.name;
    expect(filled.items.slice(0, 3).map((i) => [i.title, i.kind, i.done, project(i.projectId), i.date === null ? null : new Date(i.date).toLocaleString("sv")])).toEqual([
      ["Research what office workers and students say about cold brew", "task", true, "Gula Melaka Cold Brew launch", null],
      ["Draft the week 1 teaser posts for four channels", "task", false, "Gula Melaka Cold Brew launch", "2026-12-27 23:59:00"],
      ["Check the teaser posts against the ten compliance rules", "task", false, "Gula Melaka Cold Brew launch", "2026-12-28 23:59:00"],
    ]);
    const visits = filled.items.filter((i) => i.kind === "appointment");
    expect([visits.length, visits.every((i) => i.date !== null && !i.projectId)]).toEqual([3, true]);
    expect(filled.items.filter((i) => i.kind === "task").every((i) => project(i.projectId))).toBe(true);
    expect(samplePlanner(emptyData(), now, sampleInfo("drama-mama"), drama).items).toHaveLength(18);
    const inUse = { ...emptyData(), items: [{ ...filled.items[0], done: true }] };
    expect(samplePlanner(inUse, now)).toBe(inUse);
  });

  it("a sample fills the new pages too, and can be cleared (spec section 37)", () => {
    // The sample dates its steps from the clock, so a fixed time here would fail a day later.
    const now = Date.now(), at = new Date(now).toISOString();
    const team = apply(emptyTeam(), { type: "team.sample", sample: "kopi-kakis" });
    // Which sample is loaded is kept in the team file.
    expect(team.sample).toBe("kopi-kakis");
    expect(JSON.parse(serializeTeam(team)).sample).toBe("kopi-kakis");
    expect(parseTeam(serializeTeam(team))).toEqual(team);
    // Two loops, on the first two goals, with the coordinator as their agent and no run behind a step.
    const loops = team.goalLoops!;
    expect(loops.map((l) => [l.goal, l.state, l.phase, l.steps.map((s) => s.kind)])).toEqual([[team.goals![0].id, "review", "act", ["plan", "approval", "report"]], [team.goals![1].id, "plan", "evaluate", ["plan"]]]);
    expect(loops.every((l) => l.agent === team.coordinatorId && l.name === team.goals!.find((g) => g.id === l.goal)!.name && l.steps.every((s) => !("run" in s) && s.at < at))).toBe(true);
    expect(loops.flatMap((l) => l.steps).filter((s) => s.kind !== "approval").every((s) => s.text.length > 200)).toBe(true);
    expect(goalsWaiting(team.goalLoops, team.goals)).toBe(2);
    // Every planner item carries the mark, and there is no list.
    const planner = samplePlanner(emptyData(), now, sampleInfo("kopi-kakis"), team);
    expect([planner.lists, planner.items.every((i) => i.sample === "kopi-kakis" && i.listId === null)]).toEqual([[], true]);
    // Every card and every run that names a task is tied to that task.
    expect(team.cards.every((c) => planner.items.some((i) => i.id === c.itemId && i.title === c.title))).toBe(true);
    expect(sampleRuns(team, sampleInfo("kopi-kakis"), now).filter((r) => r.itemId).every((r) => planner.items.some((i) => i.id === r.itemId))).toBe(true);

    // Cleared: what a new, empty team is, with the CEO.
    const mine = { ...planner.items[0], id: "mine", title: "Call the bank" };
    delete mine.sample;
    const kept = withoutSampleItems({ ...planner, items: [mine, ...planner.items] }, "kopi-kakis");
    expect(kept.items.map((i) => i.title)).toEqual(["Call the bank"]);
    const cleared = clearedTeam(at);
    expect(cleared.members.map((m) => [m.kind, m.role, m.managerId])).toEqual([["human", "CEO", null]]);
    for (const key of ["sample", "goals", "goalLoops", "projects", "ontology", "ceoNotes", "teams", "teamMemory"]) expect(key in cleared, key).toBe(false);
    expect([cleared.skills, cleared.connectors, cleared.cards, cleared.groups ?? [], cleared.company.name]).toEqual([[], [], [], [], ""]);
    const file = JSON.parse(serializeTeam(cleared));
    for (const key of ["sample", "goals", "goalLoops", "projects", "ontology", "ceoNotes"]) expect(key in file, key).toBe(false);
    // After clearing, the other sample loads without a warning about replacing a team, and so does a company team.
    expect(isNewTeam(cleared)).toBe(true);
    const drama = apply(cleared, { type: "team.sample", sample: "drama-mama" });
    expect([drama.members.length, drama.sample, drama.goalLoops!.map((l) => l.state)]).toEqual([17, "drama-mama", ["review", "plan"]]);
    expect(apply(cleared, { type: "team.start" }).members).toHaveLength(6);
    // A team that is in use is not a new one: a second person, a company name or a loaded sample.
    expect([isNewTeam(emptyTeam()), isNewTeam(team), isNewTeam({ ...cleared, company: { ...cleared.company, name: "Mine" } }), isNewTeam({ ...cleared, goals: [{ id: "g", name: "Grow" }] })]).toEqual([true, false, false, false]);
    expect(applyOp(drama, { type: "team.sample", sample: "kopi-kakis" })).toMatchObject({ ok: false });
    expect(apply(drama, { type: "team.sample", sample: "kopi-kakis", replace: true }).sample).toBe("kopi-kakis");
    // A team file without `sample` is written exactly as before.
    const plain = serializeTeam(starterTeam());
    expect(plain).not.toContain('"sample"');
    expect(serializeTeam(parseTeam(plain))).toBe(plain);
  });

  it("a sample has at least three skills, two connectors switched off, and three paused workflows (spec section 37)", () => {
    const now = Date.parse("2026-12-29T02:00:00.000Z");
    for (const sample of SAMPLES) {
      const team = apply(emptyTeam(), { type: "team.sample", sample: sample.id });
      const agents = team.members.filter((m) => m.kind === "agent");
      expect(team.skills.length).toBeGreaterThanOrEqual(3);
      expect(team.skills.every((s) => agents.some((m) => m.skillIds.includes(s.id)))).toBe(true);
      expect(team.connectors.length).toBeGreaterThanOrEqual(2);
      expect(team.connectors.every((c) => !c.enabled && /^https:\/\/[a-z.]+\.example\/mcp$/.test(c.url) && agents.some((m) => m.connectorIds.includes(c.id)))).toBe(true);
      // Workflows: each job belongs to an agent, is paused, and has numbered steps, so a box is drawn for each.
      const jobs = agents.flatMap((agent) => agent.schedules.map((schedule) => ({ agent, schedule }))).sort((a, b) => a.schedule.name.localeCompare(b.schedule.name));
      expect(jobs.length).toBeGreaterThanOrEqual(3);
      const runs = sampleRuns(team, sample, now);
      for (const { agent, schedule } of jobs) {
        expect(schedule.enabled).toBe(false);
        const boxes = flowChart({ agent: agent.name, prompt: schedule.prompt, times: "Every day", next: "Paused: no next run", device: "this PC" });
        expect(boxes.filter((b) => b.kind === "step").length, schedule.name).toBeGreaterThanOrEqual(3);
        expect([boxes[0].title, boxes.at(-1)!.title]).toEqual(["Trigger", "Report to the CEO"]);
        expect(flowSummary(schedule.prompt)).toMatch(/\.$/);
      }
      // The first one has a finished run: every box is ticked and Execution has one row.
      const first = jobs[0], history = jobRuns(runs, first.schedule.id);
      expect([first.schedule.name, history.length, history[0].status, history[0].input === first.schedule.prompt]).toEqual(["Morning brief", 1, "succeeded", true]);
      const last = jobSteps(runs, history[0], (id) => team.members.find((m) => m.id === id)!.name);
      expect(last.map((s) => s.state)).toEqual(last.map(() => "done"));
      expect(flowChart({ agent: first.agent.name, prompt: first.schedule.prompt, times: "Every day", next: "Paused: no next run", device: "this PC" }, last).every((b) => b.mark === "done")).toBe(true);
    }
  });

  it("fills every section of a sample company (spec section 30)", () => {
    const at = "2026-12-29T02:00:00.000Z", now = Date.parse(at);
    for (const sample of SAMPLES) {
      const team = apply(emptyTeam(), { type: "team.sample", sample: sample.id });
      // Goals, and projects that each serve one of them and carry memory.
      expect(team.goals).toHaveLength(3);
      expect(team.projects).toHaveLength(sample.id === "kopi-kakis" ? 7 : 3);
      expect(team.projects!.every((p) => team.goals!.some((g) => g.name === p.goal) && p.about && p.memory?.length)).toBe(true);
      // The ontology has the four pages a new agent is told to read, and more.
      const titles = team.ontology!.map((p) => p.title);
      expect(titles.slice(0, 4)).toEqual(["Customers", "Suppliers", "Processes", "Policies"]);
      expect(titles).toHaveLength(6);
      // The page shows its own title, so the text does not repeat it.
      expect(team.ontology!.every((p) => !p.text.startsWith(`# ${p.title}\n`) && p.text.length > 300)).toBe(true);
      // Company memory is the CEO's: standing instructions first, then notes.
      const ceo = team.members.find((m) => m.managerId === null)!;
      const handbook = ceo.memory ?? [];
      expect([handbook.filter((n) => n.kind === "instruction").length, handbook.filter((n) => !n.kind).length]).toEqual([3, 2]);
      // Team memory is kept under a department of this team.
      const crews = allCrews(team);
      expect(Object.keys(team.teamMemory!).every((id) => crews.some((c) => c.id === id && c.kind === "department"))).toBe(true);
      expect(Object.keys(team.teamMemory!).length).toBeGreaterThanOrEqual(3);
      // Drama Mama has a team of its own with a lead and Kanban; Kopi Kaki Co. gives each of its three departments a structure and a lead.
      if (sample.id === "kopi-kakis") expect(crews.map((c) => [c.name, c.kind, c.mode, c.lead?.name, c.members.length])).toEqual([["Everyone", "everyone", "hub", "Mia", 19], ["Social media marketing", "department", "hub", "Sasha", 6], ["Video production", "department", "kanban", "Paco", 6], ["Business development", "department", "a2a", "Bella", 5], ["Kopi Social Team", "own", "hub", "Sasha", 6]]);
      else expect(team.teams!.map((t) => [t.mode, t.memberIds.length > 4, team.members.some((m) => m.id === t.leadId)])).toEqual([["kanban", true, true]]);
      // Six sticky notes, one of each colour (yellow is left out of the file).
      expect(team.ceoNotes!.map((n) => n.color ?? "yellow").sort()).toEqual(["blue", "green", "orange", "pink", "purple", "yellow"]);
      // Every card is for a project, in all four states.
      expect(team.cards.every((c) => team.projects!.some((p) => p.id === c.projectId))).toBe(true);
      expect(new Set(team.cards.map((c) => c.status))).toEqual(new Set(["todo", "blocked", "review", "done"]));
      // Three scheduled jobs, all switched off, and the file reads back the same.
      const jobs = team.members.flatMap((m) => m.schedules);
      expect([jobs.length, jobs.some((j) => j.enabled)]).toEqual([3, false]);
      expect(parseTeam(serializeTeam(team))).toEqual(team);

      // Finished work: five tasks, newest first, one of them a problem; at least two jobs have an execution.
      const runs = sampleRuns(team, sample, now);
      expect(runs.filter((r) => r.parentRunId === null).map((r) => r.status).sort()).toEqual(["failed", "succeeded", "succeeded", "succeeded", "succeeded"]);
      // A hand-over inside a task is a run of its own, under the run that asked, in the same team.
      const kids = runs.filter((r) => r.parentRunId !== null);
      expect(kids.every((k) => runs.some((r) => r.id === k.parentRunId && r.teamId === k.teamId && r.startedAt < k.startedAt && r.endedAt! > k.endedAt! && r.steps.some((s) => s.kind === "handoff" && s.at === k.endedAt)) && k.status === "succeeded")).toBe(true);
      expect(kids.length).toBe(sample.id === "kopi-kakis" ? 8 : 0);
      expect(runs.map((r) => r.startedAt)).toEqual(runs.map((r) => r.startedAt).sort().reverse());
      expect(runs.every((r) => r.endedAt! > r.startedAt && r.endedAt! <= at && r.steps.every((s) => s.at > r.startedAt && s.at < r.endedAt!))).toBe(true);
      expect(jobs.filter((j) => jobRuns(runs, j.id).length === 1).length).toBeGreaterThanOrEqual(2);
      const entries = updateEntries(runs);
      expect([entries.length, entries.filter((e) => e.problem).length, entries.filter((e) => e.kind === "report").length]).toEqual([5, 1, entries.filter((e) => e.run.job).length]);
      expect(sampleRuns(emptyTeam(), sample, now)).toEqual([]);
    }
  });

  it("Kopi Kaki Co. shows the three structures of a team: a hub, a board and a circle (spec sections 24 and 30)", () => {
    const now = Date.parse("2026-12-29T02:00:00.000Z");
    const sample = sampleInfo("kopi-kakis")!, team = apply(emptyTeam(), { type: "team.sample", sample: sample.id });
    const runs = sampleRuns(team, sample, now), planner = samplePlanner(emptyData(), now, sample, team);
    const name = (id: string) => team.members.find((m) => m.id === id)!.name;
    const shown = runs.filter((r) => r.parentRunId === null && r.teamId).map((top) => {
      const { layout, crew } = layoutOf(team, top), tree = runs.filter((r) => r.id === top.id || r.parentRunId === top.id || runs.some((p) => p.id === r.parentRunId && p.parentRunId === top.id));
      return [crew.name, layout, top.origin, name(top.memberId), planner.items.find((i) => i.id === top.itemId)?.title, tree.slice(0, -1).map((r) => `${r.origin}:${name(r.memberId)}`).sort().join(" ")];
    });
    expect(shown).toEqual([
      ["Social media marketing", "hub", "task", "Sasha", "Draft the week 1 teaser posts for four channels", "delegate:Farah delegate:Ivy delegate:Lin delegate:Pixel delegate:Rafi"],
      ["Video production", "kanban", "card", "Vera", "Record the voice-over for the launch video", ""],
      ["Business development", "a2a", "task", "Bella", "Prepare the office order offer for offices near Tiong Bahru", "message:Cara message:Cory message:Poppy"],
    ]);
    // The stored structure is the team's own, so a later change of the team does not redraw old work.
    expect(runs.filter((r) => r.parentRunId === null).map((r) => r.mode ?? "-")).toEqual(["-", "hub", "kanban", "a2a", "-"]);
    // The board of the video team: five cards, none that an agent would pick up by itself, and the run names its card.
    const board = team.cards.filter((c) => c.teamId === "dept:video production");
    expect(board.map((c) => [c.status, name(c.assigneeId!)])).toEqual([["done", "Vik"], ["done", "Sam"], ["review", "Vera"], ["todo", "Hui Min"], ["blocked", "Paco"]]);
    expect(team.cards.filter((c) => c.teamId).every((c) => !["triage", "running"].includes(c.status) && (c.status !== "todo" || team.members.find((m) => m.id === c.assigneeId)!.kind === "human"))).toBe(true);
    expect(runs.find((r) => r.origin === "card")!.input.startsWith(`Card ${board[2].id.slice(0, 8)}: ${board[2].title}\n${board[2].detail}`)).toBe(true);
    // The launch is on 1 February 2027 everywhere.
    const text = JSON.stringify(sample);
    expect([/1 Mar/.test(text), /Kopi Kakis/.test(text), text.includes("1 February 2027"), text.includes("1 to 14 February 2027"), text.includes("15 January to 14 February 2027")]).toEqual([false, false, true, true, true]);
  });

  it("adds an agent from a role template under the coordinator, with a free name", () => {
    let team = apply(emptyTeam(), { type: "team.start" });
    team = apply(team, { type: "member.template", template: "market-research" });
    team = apply(team, { type: "member.template", template: "finance" });
    const [nova2, ledger] = team.members.slice(-2);
    expect([nova2.name, nova2.role, nova2.managerId]).toEqual(["Nova 2", "Market Researcher", named(team, "Atlas").id]);
    expect([ledger.name, ledger.model.model, ledger.builtinTools]).toEqual(["Ledger", "claude-haiku-5-5", ["planner", "board"]]);
    expect(applyOp(team, { type: "member.template", template: "nope" })).toMatchObject({ ok: false });
    // Dropped on a box of the org chart it goes under that member; on the top strip an agent reports to the CEO.
    expect(named(apply(team, { type: "member.template", template: "marketing", managerId: nova2.id }), "Muse").managerId).toBe(nova2.id);
    expect(named(apply(team, { type: "member.template", template: "marketing", managerId: null }), "Muse").managerId).toBe(named(team, "You").id);
    expect(applyOp(team, { type: "member.template", template: "marketing", managerId: "gone" })).toMatchObject({ ok: false });
    // With a default model on this device, the new agent starts on it.
    const astra = apply(team, { type: "member.template", template: "sales" }, { provider: "openai", model: "gpt-6.3-astra" }).members.at(-1)!;
    expect([astra.name, astra.model]).toEqual(["Mercury", { provider: "openai", model: "gpt-6.3-astra", effort: "" }]);
    // With no members at all the team gains You as its CEO, and the new agent reports to them.
    const alone = apply(emptyTeam(), { type: "member.template", template: "sales" });
    expect(alone.members.map((m) => [m.name, m.role, m.kind, m.managerId])).toEqual([["You", "CEO", "human", null], ["Mercury", "Sales Lead", "agent", alone.members[0].id]]);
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
    // A person has no memory of their own. Only the CEO's is kept: it is the handbook (spec section 17).
    const sam = newMember("human", { name: "Sam", managerId: named(team, "You").id });
    expect(applyOp({ ...team, members: [...team.members, sam] }, { type: "memory.add", id: sam.id, text: "x" })).toMatchObject({ ok: false });
    expect(applyOp(team, { type: "memory.add", id: named(team, "You").id, text: "x" })).toMatchObject({ ok: true });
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

  it("test vector: an agent that confirms while its page is open keeps the confirmation when the page is saved (spec section 29)", () => {
    const atlas = newMember("agent", { name: "Atlas" });
    const done = { ...atlas, onboardedAt: "2026-12-31T01:00:00.000Z", onboardingNote: "I will ask first." };
    const kept = apply({ ...emptyTeam(), members: [done] }, { type: "member.save", member: { ...atlas, role: "Editor" } });
    expect(named(kept, "Atlas")).toMatchObject({ role: "Editor", onboardedAt: "2026-12-31T01:00:00.000Z", onboardingNote: "I will ask first." });
    // Nor can a draft bring a confirmation the team file does not have.
    const none = apply({ ...emptyTeam(), members: [atlas] }, { type: "member.save", member: done });
    expect("onboardedAt" in named(none, "Atlas") || "onboardingNote" in named(none, "Atlas")).toBe(false);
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
    const connector = { ...newConnector(), name: "Team notes", url: "https://notes.example.com/mcp" };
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
    for (const op of [{ type: "team.start" }, { type: "team.sample", sample: "kopi-kakis" }] as const) {
      const plain = apply(emptyTeam(), op);
      expect(plain.members.every((m) => JSON.stringify(m.model) === JSON.stringify(builtin))).toBe(true);
      const team = apply(emptyTeam(), op, flash);
      const agents = team.members.filter((m) => m.kind === "agent");
      expect(agents).toHaveLength(op.type === "team.sample" ? 16 : 5);
      expect(agents.every((m) => JSON.stringify(m.model) === JSON.stringify({ ...flash, effort: "" }))).toBe(true);
      // A human created with the team keeps the built-in value, and the default never reaches the team file as a setting.
      expect(team.members.filter((m) => m.kind === "human").every((m) => m.model.model === "claude-haiku-5-5")).toBe(true);
      expect(serializeTeam(team)).not.toContain("defaultModel");
      // Each agent has its own model object.
      expect(agents[0].model).not.toBe(agents[1].model);
    }
    // A default that cannot be used falls back to the built-in model.
    for (const bad of [{ provider: "nope", model: "x" }, { provider: "openai", model: "  " }, { provider: "openai" }, "openai", { provider: "openai", model: "x".repeat(201) }]) {
      expect(apply(emptyTeam(), { type: "team.start" }, bad as never).members[1].model).toEqual(builtin);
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

describe("groups (spec section 15)", () => {
  const base = () => apply(apply(starterTeam(), { type: "group.save", group: { id: "g-staff", name: "  Staff ", kind: "human" } }), { type: "group.save", group: { id: "g-sales", name: "Sales", kind: "agent" } });

  it("makes, renames and deletes a group without touching the people in it", () => {
    let team = base();
    expect(team.groups).toEqual([{ id: "g-staff", name: "Staff", kind: "human" }, { id: "g-sales", name: "Sales", kind: "agent" }]);
    team = apply(team, { type: "member.group", id: named(team, "You").id, groupId: "g-staff" });
    expect(groupOf(team, named(team, "You"))?.name).toBe("Staff");
    // A rename keeps the members, and never changes the kind.
    team = apply(team, { type: "group.save", group: { id: "g-staff", name: "Trainers", kind: "agent" } });
    expect(groupOf(team, named(team, "You"))).toEqual({ id: "g-staff", name: "Trainers", kind: "human" });
    team = apply(team, { type: "group.delete", id: "g-staff" });
    expect(team.members).toHaveLength(4);
    expect(named(team, "You")).not.toHaveProperty("groupId");
    team = apply(team, { type: "group.delete", id: "g-sales" });
    expect(JSON.parse(serializeTeam(team))).not.toHaveProperty("groups");
  });

  it("refuses an empty or repeated name and a group of the other kind", () => {
    const team = base();
    expect(applyOp(team, { type: "group.save", group: { id: "x", name: "  ", kind: "human" } })).toEqual({ ok: false, error: "Give the group a name." });
    expect(applyOp(team, { type: "group.save", group: { id: "x", name: "staff", kind: "human" } })).toEqual({ ok: false, error: "There is already a group called staff." });
    expect(applyOp(team, { type: "group.save", group: { id: "x", name: "Staff", kind: "agent" } }).ok).toBe(true);
    expect(applyOp(team, { type: "member.group", id: named(team, "Atlas").id, groupId: "g-staff" }).ok).toBe(false);
    // The editor: a group of the wrong kind is dropped, the right one is kept.
    expect(named(apply(team, { type: "member.save", member: { ...named(team, "Atlas"), groupId: "g-staff" } }), "Atlas")).not.toHaveProperty("groupId");
    expect(named(apply(team, { type: "member.save", member: { ...named(team, "Atlas"), groupId: "g-sales" } }), "Atlas").groupId).toBe("g-sales");
  });

  it("survives a round trip, and a bad group is skipped instead of refusing the file", () => {
    const team = base();
    const raw = JSON.parse(serializeTeam(team));
    raw.groups.push({ id: "g-staff", name: "Twice", kind: "human" }, { id: "n", name: " ", kind: "human" }, { id: "k", name: "K", kind: "robot" }, 7);
    raw.groups[0].colour = "teal";
    raw.members[0].groupId = "gone";
    const read = parseTeam(JSON.stringify(raw));
    expect(read.groups).toEqual([{ id: "g-staff", name: "Staff", kind: "human", colour: "teal" }, { id: "g-sales", name: "Sales", kind: "agent" }]);
    expect(groupOf(read, read.members[0])).toBeNull();
  });

  it("gives each sample company its groups, with everyone in one", () => {
    for (const sample of ["kopi-kakis", "drama-mama"]) {
      const team = apply(emptyTeam(), { type: "team.sample", sample });
      expect(team.groups!.length).toBeGreaterThan(3);
      expect(team.members.every((m) => groupOf(team, m))).toBe(true);
    }
  });
});

describe("scheduled jobs (spec section 15)", () => {
  const job = { ...newSchedule(), id: "job", name: " Brief ", prompt: "Say hello" };

  it("adds a job to an agent, moves it to another, keeps the later last run and deletes it", () => {
    let team = starterTeam();
    const [atlas, nova] = [named(team, "Atlas").id, named(team, "Nova").id];
    team = apply(team, { type: "schedule.save", memberId: atlas, schedule: job });
    expect(named(team, "Atlas").schedules.map((s) => s.name)).toEqual(["Brief"]);
    team = { ...team, members: team.members.map((m) => (m.id === atlas ? { ...m, schedules: [{ ...m.schedules[0], lastRunAt: "2026-12-24T01:00:00Z" }] } : m)) };
    // What the job tells the CEO is kept, and left out when it is everything (spec section 23).
    const tells = (value?: string) => apply(team, { type: "schedule.save", memberId: atlas, schedule: { ...job, tells: value } }).members.find((m) => m.id === atlas)!.schedules.find((x) => x.id === job.id)!;
    expect([tells("execution").tells, "tells" in tells("everything"), "tells" in tells("odd")]).toEqual(["execution", false, false]);
    team = apply(team, { type: "schedule.save", memberId: nova, schedule: { ...job, time: "08:00" } });
    expect(named(team, "Atlas").schedules).toEqual([]);
    expect(named(team, "Nova").schedules.map((s) => [s.time, s.lastRunAt])).toEqual([["08:00", "2026-12-24T01:00:00Z"]]);
    expect(named(apply(team, { type: "schedule.delete", id: "job" }), "Nova").schedules).toEqual([]);
  });

  it("refuses a job for a human, and one that is not ready", () => {
    const team = starterTeam();
    expect(applyOp(team, { type: "schedule.save", memberId: named(team, "You").id, schedule: job })).toEqual({ ok: false, error: "Choose the agent that does this job." });
    expect(applyOp(team, { type: "schedule.save", memberId: named(team, "Nova").id, schedule: { ...job, prompt: "" } })).toEqual({ ok: false, error: "Not ready: say what the agent should do." });
  });
});
