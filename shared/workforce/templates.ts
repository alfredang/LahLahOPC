// Role templates and the two company teams a new workforce can start from (spec section 11).
import { addDays, startOfDay } from "../planner";
import type { Item, PlannerData } from "../types";
import { newCard, newConnector, newMember, newSchedule, newSkill } from "./team";
import { iso, newAgentModel, type Member, type ModelChoice, type Team } from "./types";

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

export const SAMPLE = {
  name: "Sunrise Bakes",
  mission: "Fresh bakes for every celebration, ordered online and delivered the same day.",
  vision: "To be the first bakery Singapore families think of for a celebration.",
  about: "Sunrise Bakes is a home bakery in Singapore run by one owner. We sell celebration cakes, cookies and festive gift boxes through our website and Instagram, and deliver island-wide. Most orders come from families and small offices. Revenue is highest before Chinese New Year, Hari Raya, Deepavali and Christmas. This quarter we are working on a new website with online payment, corporate gift boxes, and faster replies to customer messages.",
};

/**
 * The sample company a learner can load into an empty team (spec section 11): the people-and-agents
 * team with a business profile, a skill, a connector, a switched-off schedule, a memory note and
 * three board cards. Loading it calls no model and fires no schedule.
 */
export function sampleCompany(base: Team, at: string = iso(), model?: ModelChoice): Team {
  const team = companyTeam({ ...base, company: { ...base.company, ...SAMPLE } }, true, model);
  const who = (name: string) => team.members.find((m) => m.name === name)!;
  const skill = { ...newSkill(), name: "House style", description: "How Sunrise Bakes writes to customers.", instructions: "Write in plain, warm English. Keep replies under 120 words. Give prices in Singapore dollars. Never promise a delivery time the owner has not confirmed." };
  const connector = { ...newConnector(), name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp" };
  const brief = { ...newSchedule(), name: "Morning brief", enabled: false, kind: "daily" as const, time: "08:00", prompt: "Look at the planner and the board, then give me today's three priorities and anything overdue." };
  const patch: Record<string, Partial<Member>> = {
    Atlas: { schedules: [brief] },
    Nova: { connectorIds: [connector.id] },
    Echo: { skillIds: [skill.id], memory: [{ at, text: "Customers ask most often about delivery times and halal ingredients." }] },
  };
  return {
    ...team,
    members: team.members.map((m) => ({ ...m, ...patch[m.name] })),
    skills: [...team.skills, skill],
    connectors: [...team.connectors, connector],
    cards: [
      ...team.cards,
      newCard({ title: "Shortlist three packaging suppliers", status: "todo", assigneeId: who("You").id }),
      newCard({ title: "Draft the Chinese New Year gift box menu", status: "review", assigneeId: who("Forge").id, result: "Proposed menu: pineapple tarts, almond cookies, kueh bangkit and a small orange butter cake. Three box sizes: S$38, S$58 and S$88." }),
      newCard({ title: "Reply template for late-delivery complaints", status: "done", assigneeId: who("Echo").id, result: "Template saved: apologise, give the new delivery time, offer a 10% voucher, and ask the owner before any refund." }),
    ],
  };
}

/** The sample projects and items. A planner that already has any item is returned exactly as it was. */
export function samplePlanner(data: PlannerData, now: number): PlannerData {
  if (data.items.length) return data;
  const site = { id: crypto.randomUUID(), name: "Website launch" }, cny = { id: crypto.randomUUID(), name: "Chinese New Year orders" };
  const day = startOfDay(now);
  const item = (title: string, kind: Item["kind"], listId: string, date: number | null): Item =>
    ({ id: crypto.randomUUID(), title, notes: "", kind, date, done: false, pinned: false, priority: "none", listId, createdAt: now, doneAt: null });
  const endOf = (days: number) => addDays(day, days + 1) - 60_000;
  return {
    ...data,
    lists: [...data.lists, site, cny],
    items: [
      item("Choose a payment provider", "task", site.id, endOf(3)),
      item("Write the product pages", "task", site.id, null),
      item("Order gift boxes and ribbons", "task", cny.id, endOf(7)),
      item("Meet the packaging supplier", "appointment", cny.id, addDays(day, 2) + 10 * 3_600_000),
    ],
  };
}
