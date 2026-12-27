// Role templates, the two company teams and the sample companies a new workforce can start from (spec sections 11 and 14).
import { addDays, startOfDay } from "../planner";
import type { Item, PlannerData } from "../types";
import samples from "./samples.json";
import { newCard, newConnector, newGroup, newMember, newSchedule, newSkill, withGroups, withTeams } from "./team";
import { iso, newAgentModel, type CardStatus, type Member, type ModelChoice, type Team } from "./types";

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
 * The team a new company starts with: Atlas (Chief of Staff, coordinator) leading Oracle, Nova, Forge
 * and Echo. With `people`, a human "You" (CEO) is at the top; without, the team is AI agents only.
 */
export function companyTeam(base: Team, people: boolean, model?: ModelChoice): Team {
  let team = base;
  const add = (m: Member) => void (team = { ...team, members: [...team.members, m] });
  const you = people ? newMember("human", { name: "You", role: "CEO" }) : null;
  if (you) add(you);
  const atlas = memberFromTemplate(team, roleTemplate("chief-of-staff")!, you?.id ?? null, model);
  add(atlas);
  for (const id of COMPANY_ROLES) add(memberFromTemplate(team, roleTemplate(id)!, atlas.id, model));
  return { ...team, coordinatorId: atlas.id };
}

/** One made-up company of shared/workforce/samples.json, which the iPhone, iPad and native Mac apps also read. */
export interface Sample {
  id: string; title: string; summary: string;
  company: { name: string; mission: string; vision: string; about: string };
  coordinator: string;
  members: { name: string; role: string; kind: string; department?: string; responsibilities?: string; reportsTo: string | null; soul?: string; systemPrompt?: string; schedules?: { name: string; time: string; prompt: string }[]; memory?: string[]; skills?: string[]; connectors?: string[] }[];
  groups?: { name: string; kind: string; members: string[] }[];
  skills: { name: string; description: string; instructions: string }[];
  connectors: { name: string; url: string }[];
  cards: { title: string; status: string; assignee: string; result: string }[];
  planner: { lists: string[]; items: { title: string; kind: string; list: number; days: number | null; hour?: number }[] };
}
export const SAMPLES: Sample[] = samples;
export const sampleInfo = (id: unknown) => SAMPLES.find((s) => s.id === id);

/**
 * A sample company to explore (spec section 14): the whole team with a business profile, a skill, a
 * connector, a switched-off schedule, a memory note and three board cards. It takes the place of the
 * members, skills, connectors and cards in `base`. Loading it calls no model and fires no schedule.
 */
export function sampleCompany(base: Team, sample: Sample = SAMPLES[0], at: string = iso(), model: ModelChoice = newAgentModel(null)): Team {
  const skills = sample.skills.map((s) => ({ ...newSkill(), ...s }));
  const connectors = sample.connectors.map((c) => ({ ...newConnector(), ...c }));
  const idOf = (list: { id: string; name: string }[], name: string) => list.find((x) => x.name === name)!.id;
  const members = sample.members.map((m) => newMember(m.kind === "human" ? "human" : "agent", {
    name: m.name, role: m.role, ...(m.department ? { department: m.department } : {}), ...(m.responsibilities ? { responsibilities: m.responsibilities } : {}),
    ...(m.kind === "human" ? {} : {
      soul: m.soul, systemPrompt: m.systemPrompt, model: { ...model },
      schedules: (m.schedules ?? []).map((s) => ({ ...newSchedule(), ...s, enabled: false, kind: "daily" as const })),
      skillIds: (m.skills ?? []).map((n) => idOf(skills, n)), connectorIds: (m.connectors ?? []).map((n) => idOf(connectors, n)),
      ...(m.memory ? { memory: m.memory.map((text) => ({ at, text })) } : {}),
    }),
  }));
  sample.members.forEach((m, i) => { members[i].managerId = m.reportsTo === null ? null : idOf(members, m.reportsTo); });
  const groups = (sample.groups ?? []).map((g) => {
    const group = newGroup(g.kind === "human" ? "human" : "agent", g.name);
    for (const m of members) if (g.members.includes(m.name)) m.groupId = group.id;
    return group;
  });
  return withGroups({
    ...withTeams(base, []), company: { ...base.company, ...sample.company }, coordinatorId: idOf(members, sample.coordinator), members, skills, connectors,
    cards: sample.cards.map((c) => newCard({ title: c.title, status: c.status as CardStatus, assigneeId: idOf(members, c.assignee), result: c.result })),
  }, groups);
}

/** The sample projects and items. A planner that already has any item is returned exactly as it was. */
export function samplePlanner(data: PlannerData, now: number, sample: Sample = SAMPLES[0]): PlannerData {
  if (data.items.length) return data;
  const lists = sample.planner.lists.map((name) => ({ id: crypto.randomUUID(), name }));
  const day = startOfDay(now);
  const when = (days: number | null, hour?: number) => (days === null ? null : hour === undefined ? addDays(day, days + 1) - 60_000 : addDays(day, days) + hour * 3_600_000);
  const items = sample.planner.items.map((i): Item => ({
    id: crypto.randomUUID(), title: i.title, notes: "", kind: i.kind as Item["kind"], date: when(i.days, i.hour), done: false, pinned: false, priority: "none", listId: lists[i.list].id, createdAt: now, doneAt: null,
  }));
  return { ...data, lists: [...data.lists, ...lists], items };
}
