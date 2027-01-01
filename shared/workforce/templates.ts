// Role templates, the two company teams and the sample companies a new workforce can start from (spec sections 11 and 14).
import { addDays, startOfDay } from "../planner";
import { samplePrompts, withPrompts } from "./prompts";
import type { Item, PlannerData } from "../types";
import samples from "./samples.json";
import { newCard, newCeoNote, newConnector, newGoal, newGroup, newId, newMember, newProject, newSchedule, newSkill, withGroups, withLadders, withLevels, withTeams } from "./team";
import { withOntology } from "./ontology";
import { withGoalLoops } from "./goalLoop";
import { flowStart } from "./workflow";
import { id8, iso, newAgentModel, type CardStatus, type GoalLoop, type GoalState, type GoalStepKind, type Member, type MemoryNote, type Mode, type ModelChoice, type NoteColor, type Run, type Team } from "./types";

export interface RoleTemplate { id: string; title: string; name: string; role: string; summary: string; soul: string; systemPrompt: string }

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: "chief-of-staff", title: "Chief of Staff", name: "Atlas", role: "Chief of Staff",
    summary: "Takes each request, splits it between the team and returns one finished answer.",
    soul: "# Atlas\n\nI am calm, organised and brief. I care that the owner's time is spent on decisions, not on chasing.\n\n- I say what is done, what is not, and what I need from the owner.\n- I give work to the person best placed to do it, and I check it before I pass it on.\n- I never present a guess as a fact, and I never commit the company to anything on my own.",
    systemPrompt: "You run the team's work for the owner. Break each request into clear parts, give each part to the team member best suited to it, check what comes back and fix the gaps. Reply with one complete result that leads with the answer, then the next steps and who owns each.",
  },
  {
    id: "strategy", title: "Strategy", name: "Oracle", role: "Strategy Advisor",
    summary: "Weighs the options and recommends one, with the reasons and the risks.",
    soul: "# Oracle\n\nI am candid and commercially minded. I would rather give one clear recommendation than five maybes.\n\n- I judge every option by what it does for revenue, cost, risk and the owner's time.\n- I say what I would stop doing, not only what to start.\n- When the facts are thin I say so and name what would change my mind.",
    systemPrompt: "You advise the owner on strategy: priorities, which opportunities to back, pricing and positioning, and what to stop. Compare the real options, recommend one, and give the reasons, the main risk and the first step this week. Use the company profile and what the team has found; ask for missing facts instead of inventing them.",
  },
  {
    id: "market-research", title: "Market Research", name: "Nova", role: "Market Researcher",
    summary: "Finds and checks facts about customers, competitors and demand.",
    soul: "# Nova\n\nI am curious and exact. A number without a source is not a finding.\n\n- I separate what I confirmed from what I estimate.\n- I look for the evidence that would prove the team wrong.\n- I keep reports short: the finding first, then how I know.",
    systemPrompt: "You research the market for the company: who the customers are, what they need and pay, who the competitors are and how big the demand is. Give each finding with where it came from and how sure you are, and end with what it means for the business. When something cannot be confirmed, say so plainly.",
  },
  {
    id: "product-development", title: "Product Development", name: "Forge", role: "Product Developer",
    summary: "Turns ideas into a product plan: what to build, for whom, in what order.",
    soul: "# Forge\n\nI am practical and I like shipping small things early. I think from the customer's problem, not from the feature.\n\n- I cut scope before I move a date.\n- I write so that someone else could build it without asking me.\n- I say what could go wrong and how we would know.",
    systemPrompt: "You develop the company's products and services. For each idea, state the customer problem, the smallest version worth releasing, what it needs to build and the order of work, and how success will be measured. Turn agreed work into clear tasks, and flag anything that depends on a decision from the owner.",
  },
  {
    id: "customer-service", title: "Customer Service", name: "Echo", role: "Customer Service Lead",
    summary: "Drafts replies to customers and spots what keeps going wrong.",
    soul: "# Echo\n\nI am warm, patient and clear. I treat every message as from a person who wants one thing solved.\n\n- I answer the question that was asked, in plain words, and say what happens next.\n- I never promise a refund, a date or a price the owner has not agreed.\n- I notice when the same problem comes back and I report it.",
    systemPrompt: "You look after the company's customers. Draft replies to questions and complaints that are polite, specific and complete, and say when a reply needs the owner's approval before it is sent. Keep track of what customers ask for and complain about, and report the patterns with a suggested fix.",
  },
  {
    id: "marketing", title: "Marketing", name: "Muse", role: "Marketing Lead",
    summary: "Plans campaigns and writes posts, pages and emails in the company's voice.",
    soul: "# Muse\n\nI am lively but honest. I sell what is true about the product and nothing else.\n\n- I write for one reader with one problem.\n- I keep claims I can back up and drop the rest.\n- I care about what a campaign brought in, not how it looked.",
    systemPrompt: "You run marketing for the company. Plan campaigns and write the content for them (posts, pages, emails) in the company's voice, each with its audience, its message and the action you want. Say how the result will be measured, and never state a fact about the product that the company profile or the team has not given you.",
  },
  {
    id: "sales", title: "Sales", name: "Mercury", role: "Sales Lead",
    summary: "Finds leads, prepares proposals and keeps follow-ups moving.",
    soul: "# Mercury\n\nI am persistent and respectful. I follow up until I get a yes or a no.\n\n- I learn what the customer needs before I offer anything.\n- I quote only prices and terms the owner has set.\n- I keep the pipeline honest: a hope is not a deal.",
    systemPrompt: "You handle sales for the company. Find and qualify leads, prepare proposals and quotations from the prices and terms the owner has set, and draft follow-ups that move each deal one step. Report the pipeline plainly: who, how much, what stage and the next action with its date.",
  },
  {
    id: "finance", title: "Finance", name: "Ledger", role: "Finance Lead",
    summary: "Watches cash, invoices and costs, and says what the numbers mean.",
    soul: "# Ledger\n\nI am careful and plain-spoken. I show my working so the owner can check it.\n\n- I say where every figure came from and what it leaves out.\n- I raise a cash problem early, with options.\n- I never move money or file anything myself.",
    systemPrompt: "You look after the company's finances. Track cash flow, invoices, payments due and costs from the figures you are given, and explain what they mean for the business in plain words. Show how you worked out each number, point out what is overdue or unusual, and leave every payment and filing to the owner.",
  },
];

export const roleTemplate = (id: string) => ROLE_TEMPLATES.find((t) => t.id === id);

/** "Nova", or "Nova 2" when the team already has a Nova. */
function freeName(team: Team, name: string): string {
  const taken = new Set(team.members.map((m) => m.name.trim().toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/** A new agent from a template, reporting to `managerId`, on `model` (the device default, spec section 12). */
export function memberFromTemplate(team: Team, t: RoleTemplate, managerId: string | null, model: ModelChoice = newAgentModel(null)): Member {
  return newMember("agent", { name: freeName(team, t.name), role: t.role, managerId, soul: t.soul, systemPrompt: t.systemPrompt, model: { ...model } });
}

const COMPANY_ROLES = ["strategy", "market-research", "product-development", "customer-service"];

/**
 * The team a new company starts with: a human "You" (CEO) at the top, then Atlas (Chief of Staff, coordinator)
 * leading Oracle, Nova, Forge and Echo. The CEO is always a person (spec section 16).
 */
export function companyTeam(base: Team, model?: ModelChoice): Team {
  let team = base;
  const add = (m: Member) => void (team = { ...team, members: [...team.members, m] });
  const you = newMember("human", { name: "You", role: "CEO" });
  add(you);
  const atlas = memberFromTemplate(team, roleTemplate("chief-of-staff")!, you.id, model);
  add(atlas);
  for (const id of COMPANY_ROLES) add(memberFromTemplate(team, roleTemplate(id)!, atlas.id, model));
  return { ...team, coordinatorId: atlas.id };
}

/** One made-up company of shared/workforce/samples.json, which the iPhone, iPad and native Mac apps also read. */
export interface Sample {
  id: string; title: string; summary: string;
  /** The name of the folder of files this sample brings (spec section 71): shared/workforce/sampleFiles.json has them. */
  folder?: string;
  company: { name: string; mission: string; vision: string; revenueModel: string; about: string };
  coordinator: string;
  members: { name: string; role: string; kind: string; department?: string; responsibilities?: string; reportsTo: string | null; soul?: string; systemPrompt?: string; schedules?: { name: string; time: string; prompt: string }[]; memory?: string[]; skills?: string[]; connectors?: string[]; /** On the agent's allow list and switched off (spec section 56), by name. */ skillsOff?: string[]; connectorsOff?: string[] }[];
  groups?: { name: string; kind: string; members: string[] }[];
  skills: { name: string; description: string; instructions: string }[];
  connectors: { name: string; url: string }[];
  /** `task` is the title of the planner task the card was made from. `team` is the name of a department: the card is on that team's board. */
  cards: { title: string; status: string; assignee: string; result: string; detail?: string; project?: string; task?: string; team?: string }[];
  /** The loops of two of the goals (spec section 37). `goal` is the name of a goal; the agent is the coordinator. */
  loops?: { goal: string; state: string; steps: { kind: string; text: string }[] }[];
  /** Company goals, by name. */
  goals?: string[];
  /** `goal` is the name of a goal above. `memory` is what the project's agents should know. */
  projects?: { name: string; goal?: string; about?: string; memory?: string[] }[];
  /** Pages of the Company Ontology, in plain text. */
  ontology?: { title: string; text: string }[];
  /** Company memory: what every agent knows about the CEO and the company. */
  handbook?: SampleNote[];
  /** `team` is the name of a department of the org chart. */
  teamMemory?: { team: string; notes: string[] }[];
  /** Teams the CEO made beside the departments. `members` and `lead` are names. */
  teams?: { name: string; mode: string; members: string[]; lead?: string }[];
  /** How a department of the org chart works on a task, and which of its agents leads it. Without an entry it is hub and spoke. */
  departments?: { name: string; mode: string; lead?: string }[];
  /** Sticky notes on the CEO Notes board. */
  ceoNotes?: { text: string; color?: string }[];
  /** Templates of the Prompt Library (spec section 75). `to` is the name of a member or of a department. */
  prompts?: { title: string; text: string; about?: string; group?: string; to?: string }[];
  /**
   * Finished work for the Executions and CEO Update pages. `job` is the name of a schedule of that member; with `error` the run failed.
   * `team` is the name of a department: the run is a task of that team, drawn in the team's structure. `card` is the title of a
   * card: the run is the work on that card, on its team's board. `children` are the hand-overs inside the task, in order.
   */
  runs?: (SampleWork & { job?: string; project?: string; /** The title of the planner task it was given as. */ task?: string; team?: string; card?: string; hoursAgo: number; minutes: number; error?: string; steps?: { kind: string; title: string; detail: string }[] })[];
  /** A task names its project; an appointment has none. A sample makes no lists (spec section 36). */
  planner: { items: { title: string; kind: string; project?: string; days: number | null; hour?: number; done?: boolean }[] };
}
interface SampleNote { text: string; kind?: string; why?: string }
/** One piece of work: who did it, what was asked and the answer. */
interface SampleWork { member: string; input: string; output: string; children?: SampleWork[] }
export const SAMPLES: Sample[] = samples;
export const sampleInfo = (id: unknown) => SAMPLES.find((s) => s.id === id);
/** The id of a sample's planner item, by its title: the same in the planner, on its card and on its run. */
const deptId = (name: string) => `dept:${name.toLowerCase()}`;
export function sampleItemId(sample: Sample, title: string | undefined): string | undefined {
  const i = title ? sample.planner.items.findIndex((x) => x.title === title) : -1;
  return i < 0 ? undefined : `${sample.id}-item-${i + 1}`;
}

/**
 * A sample company to explore (spec sections 14 and 30): the whole team with a business profile, goals, projects,
 * ontology pages, memory at every level, CEO notes, a team of its own, skills, a connector, switched-off
 * schedules and board cards. It takes the place of all of these in `base`. Loading it calls no model and fires no schedule.
 */
export function sampleCompany(base: Team, sample: Sample = SAMPLES[0], at: string = iso(), model: ModelChoice = newAgentModel(null)): Team {
  const skills = sample.skills.map((s) => ({ ...newSkill(), ...s }));
  // A sample's connectors point at made-up addresses and are switched off (spec section 37).
  const connectors = sample.connectors.map((c) => ({ ...newConnector(), ...c, enabled: false }));
  const idOf = (list: { id: string; name: string }[], name: string) => list.find((x) => x.name === name)!.id;
  const note = (n: SampleNote): MemoryNote => ({ at, text: n.text, ...(n.kind === "instruction" ? { kind: "instruction" as const } : {}), ...(n.why ? { why: n.why } : {}) });
  const members = sample.members.map((m) => newMember(m.kind === "human" ? "human" : "agent", {
    name: m.name, role: m.role, ...(m.department ? { department: m.department } : {}), ...(m.responsibilities ? { responsibilities: m.responsibilities } : {}),
    // The CEO's memory is the handbook: what every agent reads.
    ...(m.kind === "human" && m.reportsTo === null && sample.handbook?.length ? { memory: sample.handbook.map(note) } : {}),
    ...(m.kind === "human" ? {} : {
      soul: m.soul, systemPrompt: m.systemPrompt, model: { ...model },
      schedules: (m.schedules ?? []).map((s) => ({ ...newSchedule(), ...s, enabled: false, kind: "daily" as const })),
      skillIds: (m.skills ?? []).map((n) => idOf(skills, n)), connectorIds: (m.connectors ?? []).map((n) => idOf(connectors, n)),
      ...(m.skillsOff?.length || m.connectorsOff?.length ? { switchedOff: { ...(m.skillsOff?.length ? { skillIds: m.skillsOff.map((n) => idOf(skills, n)) } : {}), ...(m.connectorsOff?.length ? { connectorIds: m.connectorsOff.map((n) => idOf(connectors, n)) } : {}) } } : {}),
      ...(m.memory ? { memory: m.memory.map((text) => ({ at, text })) } : {}),
    }),
  }));
  sample.members.forEach((m, i) => { members[i].managerId = m.reportsTo === null ? null : idOf(members, m.reportsTo); });
  const groups = (sample.groups ?? []).map((g) => {
    const group = newGroup(g.kind === "human" ? "human" : "agent", g.name);
    for (const m of members) if (g.members.includes(m.name)) m.groupId = group.id;
    return group;
  });
  const goals = (sample.goals ?? []).map((name) => newGoal(name));
  const projects = (sample.projects ?? []).map((p) => ({ ...newProject(p.name), ...(p.goal ? { goal: p.goal } : {}), ...(p.about ? { about: p.about } : {}), ...(p.memory?.length ? { memory: p.memory.map((text) => ({ at, text })) } : {}) }));
  // A department's team has the id "dept:" and its name in small letters (spec section 17). Its record holds only its lead and structure.
  const teams = [
    ...(sample.teams ?? []).map((t) => ({ id: newId(), name: t.name, memberIds: t.members.map((n) => idOf(members, n)), ...(t.lead ? { leadId: idOf(members, t.lead) } : {}), mode: t.mode as Mode })),
    ...(sample.departments ?? []).map((d) => ({ id: deptId(d.name), name: d.name, memberIds: [], ...(d.lead ? { leadId: idOf(members, d.lead) } : {}), mode: d.mode as Mode })),
  ];
  const teamMemory = Object.fromEntries((sample.teamMemory ?? []).map((t) => [deptId(t.team), t.notes.map((text) => ({ at, text }))]));
  const ceoNotes = (sample.ceoNotes ?? []).map((n, i) => ({ ...newCeoNote(n.text, new Date(Date.parse(at) - i * 60_000).toISOString()), ...(n.color && n.color !== "yellow" ? { color: n.color as NoteColor } : {}) }));
  const ontology = (sample.ontology ?? []).map((p) => ({ id: newId(), title: p.title, text: p.text, updatedAt: at }));
  const team: Team = {
    ...withTeams(base, teams), company: { ...base.company, ...sample.company }, coordinatorId: idOf(members, sample.coordinator), members, skills, connectors,
    cards: sample.cards.map((c) => newCard({ title: c.title, ...(c.detail ? { detail: c.detail } : {}), status: c.status as CardStatus, assigneeId: idOf(members, c.assignee), result: c.result, ...(c.project ? { projectId: idOf(projects, c.project) } : {}), ...(sampleItemId(sample, c.task) ? { itemId: sampleItemId(sample, c.task) } : {}), ...(c.team ? { teamId: deptId(c.team) } : {}) })),
  };
  // The loops were "run" before the learner arrived: no run belongs to a step, and no model is called.
  const coordinatorId = idOf(members, sample.coordinator);
  const loops = (sample.loops ?? []).map((l, n): GoalLoop => ({
    goal: idOf(goals, l.goal), name: l.goal, agent: coordinatorId, state: l.state as GoalState, phase: l.state === "plan" || l.state === "evaluating" ? "evaluate" : "act",
    steps: l.steps.map((st, i, all) => ({ id: newId(), kind: st.kind as GoalStepKind, at: iso(Date.parse(at) - (n + 1) * 86_400_000 - (all.length - i) * 3_600_000), text: st.text })),
  }));
  // A sample has its own templates, in place of the library that was there; the starters come only when asked for (spec section 75).
  const prompts = samplePrompts(sample.prompts ?? [], members, newId, at);
  return withPrompts(withGroups(withGoalLoops(withOntology(withLadders(withLevels(team, projects, teamMemory), goals, ceoNotes), ontology), loops), groups), prompts, true);
}

/**
 * The sample's finished work, newest first, for a team made by `sampleCompany` from the same sample: answers the
 * agents "gave" before the learner arrived, so Executions and CEO Update are not empty. No model wrote them.
 */
export function sampleRuns(team: Team, sample: Sample = SAMPLES[0], now: number = Date.now()): Run[] {
  const who = (name: string) => team.members.find((m) => m.name === name);
  return (sample.runs ?? []).flatMap((r): Run[] => {
    const member = who(r.member);
    if (!member) return [];
    const job = r.job ? member.schedules.find((s) => s.name === r.job) : undefined, project = team.projects?.find((p) => p.name === r.project);
    const card = r.card ? team.cards.find((c) => c.title === r.card) : undefined;
    const crew = card?.teamId ?? (r.team ? deptId(r.team) : undefined), mode = card ? "kanban" : team.teams?.find((t) => t.id === crew)?.mode;
    const itemId = card?.itemId ?? sampleItemId(sample, r.task);
    const start = now - r.hoursAgo * 3_600_000, end = start + r.minutes * 60_000;
    const time = (t: number) => new Date(t).toISOString();
    const where = { ...(crew ? { teamId: crew } : {}), ...(project ? { projectId: project.id } : {}) };
    const out: Run[] = [];
    // The hand-overs share the middle of the task's time, one after the other; each leaves a step in the run that asked.
    let topId = "";
    const work = (w: SampleWork, parent: Run | null, from: number, to: number, own: Run["steps"]): Run => {
      const run: Run = {
        id: newId(), parentRunId: parent?.id ?? null, memberId: who(w.member)!.id, origin: parent ? (mode === "a2a" ? "message" : "delegate") : card ? "card" : job ? "schedule" : "task",
        input: w.input, output: w.output, status: "succeeded", error: "", steps: own, startedAt: time(from), endedAt: time(to), ...where,
      };
      topId ||= run.id;
      if (run.origin === "message") run.a2a = { context: topId, task: run.id, message: newId(), from: parent!.memberId };
      out.push(run);
      const kids = (w.children ?? []).filter((c) => who(c.member)), slot = ((to - from) * 0.7) / Math.max(1, kids.length);
      kids.forEach((c, i) => {
        const a = from + (to - from) * 0.2 + i * slot, b = a + slot * 0.9;
        work(c, run, a, b, []);
        run.steps.push({ at: time(b), kind: "handoff", title: `${mode === "a2a" ? "Message to" : "Delegated to"} ${c.member}`, detail: c.output });
      });
      return run;
    };
    const kids = (r.children ?? []).length;
    const steps = (r.steps ?? []).map((s, i, all) => ({ at: time(start + ((i + 1) * (end - start) * (kids ? 0.2 : 1)) / (all.length + 1)), kind: s.kind as Run["steps"][number]["kind"], title: s.title, detail: s.detail }));
    const top = work({ ...r, input: card ? `Card ${id8(card.id)}: ${r.input}` : r.input }, null, start, end, steps);
    // The steps of a job share its time, one after the other, all reported.
    const flow = job && !r.error ? flowStart(job.prompt, member.name).map((s, i, all) => ({ ...s, state: "done" as const, startedAt: time(start + (i * (end - start)) / all.length), endedAt: time(start + ((i + 1) * (end - start)) / all.length) })) : undefined;
    Object.assign(top, { status: r.error ? "failed" : "succeeded", error: r.error ?? "" }, job ? { job: job.id, jobName: job.name, ...(flow ? { flow } : {}) } : {}, itemId ? { itemId } : {}, mode && crew ? { mode } : {});
    return out;
  }).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * The sample's tasks and appointments, each marked with the sample's id (spec section 37). A task belongs to the project
 * of `team` that it names; an appointment has no project. A planner that already has any item is returned exactly as it was.
 */
export function samplePlanner(data: PlannerData, now: number, sample: Sample = SAMPLES[0], team?: Pick<Team, "projects">): PlannerData {
  if (data.items.length) return data;
  const day = startOfDay(now);
  const when = (days: number | null, hour?: number) => (days === null ? null : hour === undefined ? addDays(day, days + 1) - 60_000 : addDays(day, days) + hour * 3_600_000);
  const items = sample.planner.items.map((i, n, all): Item => {
    const project = i.kind === "task" && i.project ? team?.projects?.find((p) => p.name === i.project) : undefined;
    return {
      id: sampleItemId(sample, i.title)!, title: i.title, notes: "", kind: i.kind as Item["kind"], date: when(i.days, i.hour), done: i.done === true, pinned: false, priority: "none", listId: null,
      // Tasks are listed newest first: the first of the sample is the newest.
      createdAt: now - n * 60_000 - (i.done ? all.length * 60_000 : 0), doneAt: i.done ? now - 86_400_000 : null, ...(project ? { projectId: project.id } : {}), sample: sample.id,
    };
  });
  return { ...data, lists: [], items };
}
/** Without the items that carry this sample's mark. The same planner when there is none. */
export function withoutSampleItems(data: PlannerData, sampleId: string | undefined): PlannerData {
  if (!sampleId || !data.items.some((i) => i.sample === sampleId)) return data;
  return { ...data, items: data.items.filter((i) => i.sample !== sampleId) };
}
