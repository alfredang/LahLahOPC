// Reading, checking and editing a team file. Every edit returns a new team; nothing here touches disk.
import {
  ABOUT_MAX, BUILTIN_MODEL, MEMORY_MAX_NOTES, MEMORY_NOTE_MAX, MODES, RESPONSIBILITIES_MAX, SCHEMA, SOUL_MAX, STATUSES, VISION_MAX, cut, id8, iso, newAgentModel,
  type Card, type DefaultModel, type CardStatus, type Connector, type Group, type Knowledge, type Member, type MemoryNote, type Schedule, type Skill, type Team, type TeamRecord, type Webhook,
} from "./types";
import { cleanKnowledge } from "./knowledge";
import { scheduleProblem } from "./schedule";

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const newId = () => crypto.randomUUID().toLowerCase();

export class TeamFileError extends Error {}

export const emptyTeam = (): Team => ({
  schema: SCHEMA, company: { name: "", mission: "" }, mode: "hub", coordinatorId: null, reviewBeforeDone: true,
  members: [], connectors: [], skills: [], cards: [],
});

export const newSchedule = (): Schedule => ({
  id: newId(), name: "", prompt: "", enabled: true, kind: "daily", everyMinutes: 60, time: "07:00", weekdays: [1, 2, 3, 4, 5], cron: "", lastRunAt: null,
});
export const newWebhook = (direction: "out" | "in"): Webhook => ({
  id: newId(), name: "", enabled: true, direction, url: "", events: ["run.succeeded", "run.failed"], prompt: "",
});
export const newMember = (kind: "agent" | "human", patch: Partial<Member> = {}): Member => ({
  id: newId(), kind, name: "", role: "", managerId: null, enabled: true, systemPrompt: "",
  model: newAgentModel(null), runner: "api",
  connectorIds: [], builtinTools: ["planner", "board"], skillIds: [], schedules: [], webhooks: [], contact: "", updatedAt: iso(), ...patch,
});
export const newConnector = (): Connector => ({ id: newId(), name: "", url: "", enabled: true, updatedAt: iso() });
export const newGroup = (kind: Group["kind"], name = ""): Group => ({ id: newId(), name, kind });
export const newKnowledge = (title = "", text = ""): Knowledge => ({ id: newId(), title, text, updatedAt: iso() });
export const newSkill = (): Skill => ({ id: newId(), name: "", description: "", instructions: "", updatedAt: iso() });
export const newCard = (patch: Partial<Card> = {}): Card => {
  const now = iso();
  return {
    id: newId(), title: "", detail: "", status: "triage", assigneeId: null, createdBy: "admin", parentId: null,
    comments: [], result: "", runningOn: "", createdAt: now, updatedAt: now, ...patch,
  };
};

function readSchedule(raw: Obj): Schedule {
  return {
    ...raw,
    id: str(raw.id) || newId(), name: str(raw.name), prompt: str(raw.prompt), enabled: bool(raw.enabled, true),
    kind: ["interval", "daily", "weekly", "cron"].includes(raw.kind) ? raw.kind : "daily",
    everyMinutes: Number.isFinite(raw.everyMinutes) ? raw.everyMinutes : 60, time: str(raw.time, "07:00"),
    weekdays: Array.isArray(raw.weekdays) ? raw.weekdays.filter((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 7) : [],
    cron: str(raw.cron), lastRunAt: typeof raw.lastRunAt === "string" ? raw.lastRunAt : null,
  };
}
function readWebhook(raw: Obj): Webhook {
  return {
    ...raw,
    id: str(raw.id) || newId(), name: str(raw.name), enabled: bool(raw.enabled, true), direction: raw.direction === "in" ? "in" : "out",
    url: str(raw.url), events: strings(raw.events), prompt: str(raw.prompt),
  };
}
/** One line, single spaces, at most 500 characters. */
export const cleanNote = (text: unknown) => cut(String(typeof text === "string" ? text : "").replace(/\s+/g, " ").trim(), MEMORY_NOTE_MAX);
const readMemory = (raw: unknown): MemoryNote[] =>
  objects(raw).map((n) => ({ ...n, at: str(n.at) || iso(), text: cleanNote(n.text) })).filter((n) => n.text).slice(-MEMORY_MAX_NOTES);

/** A name on one line, at most 80 characters. */
export const cleanName = (text: unknown) => cut(str(text).replace(/\s+/g, " ").trim(), 80);

/** Drops the 4.1 fields that are empty, so a team that does not use them is written as a 4.0 app wrote it. */
export function tidyMember(m: Member): Member {
  const { soul, memory, groupId, department, responsibilities, knowledge, ...rest } = m;
  const out: Member = rest;
  if (typeof responsibilities === "string" && responsibilities.trim()) out.responsibilities = cut(responsibilities, RESPONSIBILITIES_MAX);
  const texts = cleanKnowledge(knowledge ?? []);
  if (texts.length) out.knowledge = texts;
  if (groupId) out.groupId = groupId;
  if (cleanName(department)) out.department = cleanName(department);
  if (typeof soul === "string" && soul.trim()) out.soul = cut(soul, SOUL_MAX);
  if (memory?.length) out.memory = memory;
  return out;
}
function tidyCompany(c: Team["company"]): Team["company"] {
  const { vision, about, ...rest } = c;
  const out: Team["company"] = rest;
  if (typeof vision === "string" && vision.trim()) out.vision = cut(vision, VISION_MAX);
  if (typeof about === "string" && about.trim()) out.about = cut(about, ABOUT_MAX);
  return out;
}

function readMember(raw: Obj): Member {
  const model = isObj(raw.model) ? raw.model : {};
  return tidyMember({
    ...raw,
    soul: str(raw.soul), memory: readMemory(raw.memory), groupId: str(raw.groupId), department: str(raw.department), responsibilities: str(raw.responsibilities),
    knowledge: objects(raw.knowledge).map((k) => ({ ...k, id: str(k.id) || newId(), title: str(k.title), text: str(k.text), updatedAt: str(k.updatedAt) || iso() })),
    id: raw.id, kind: raw.kind === "human" ? "human" : "agent", name: str(raw.name), role: str(raw.role),
    managerId: typeof raw.managerId === "string" ? raw.managerId : null, enabled: bool(raw.enabled, true), systemPrompt: str(raw.systemPrompt),
    model: { ...model, provider: str(model.provider, "anthropic") as Member["model"]["provider"], model: str(model.model, BUILTIN_MODEL.model), effort: str(model.effort) },
    runner: str(raw.runner, "api"), connectorIds: strings(raw.connectorIds),
    builtinTools: strings(raw.builtinTools).filter((t) => t === "planner" || t === "board") as Member["builtinTools"],
    skillIds: strings(raw.skillIds), schedules: objects(raw.schedules).map(readSchedule), webhooks: objects(raw.webhooks).map(readWebhook),
    contact: str(raw.contact), updatedAt: str(raw.updatedAt) || iso(),
  });
}
function readCard(raw: Obj): Card {
  const now = iso();
  const { teamId, itemId, ...rest } = raw;
  return {
    ...rest, ...(str(teamId) ? { teamId } : {}), ...(str(itemId) ? { itemId } : {}),
    id: raw.id, title: str(raw.title), detail: str(raw.detail), status: STATUSES.includes(raw.status) ? raw.status : "triage",
    assigneeId: typeof raw.assigneeId === "string" ? raw.assigneeId : null, createdBy: str(raw.createdBy, "admin"),
    parentId: typeof raw.parentId === "string" ? raw.parentId : null,
    comments: objects(raw.comments).map((c) => ({ ...c, by: str(c.by, "admin"), at: str(c.at) || now, text: str(c.text) })),
    result: str(raw.result), runningOn: str(raw.runningOn), createdAt: str(raw.createdAt) || now, updatedAt: str(raw.updatedAt) || now,
  };
}

/** Groups are only for sorting the pages, so a bad one is skipped instead of refusing the file. */
function readGroups(raw: unknown): Group[] {
  const seen = new Set<string>();
  return objects(raw).flatMap((g) => {
    const name = str(g.name).trim();
    if (typeof g.id !== "string" || !g.id || seen.has(g.id) || !name || (g.kind !== "agent" && g.kind !== "human")) return [];
    seen.add(g.id);
    return [{ ...g, id: g.id, name, kind: g.kind } as Group];
  });
}
/** A team with no groups is written without the key, as an older app wrote it. */
export function withGroups(team: Team, groups: Group[]): Team {
  const { groups: _old, ...rest } = team;
  return groups.length ? { ...rest, groups } : rest;
}
export const groupsOf = (team: Team, kind: Group["kind"]) => (team.groups ?? []).filter((g) => g.kind === kind);
/** The group a member is shown in, or null: a group that is gone, or that holds the other kind, counts as none. */
export const groupOf = (team: Team, m: Member) => groupsOf(team, m.kind).find((g) => g.id === m.groupId) ?? null;

/** Removes a group. Its members stay on the team, in no group. */
export function deleteGroup(team: Team, id: string): Team {
  const next = withGroups(team, (team.groups ?? []).filter((g) => g.id !== id));
  return { ...next, members: team.members.map((m) => (m.groupId === id ? tidyMember({ ...m, groupId: undefined, updatedAt: iso() }) : m)) };
}

/** Teams, read like groups: a bad one is skipped. One of the org chart's that is gone is kept, and does nothing. */
function readTeams(raw: unknown): TeamRecord[] {
  const seen = new Set<string>();
  return objects(raw).flatMap(({ leadId, ...t }) => {
    const name = cleanName(t.name);
    if (typeof t.id !== "string" || !t.id || seen.has(t.id) || !name) return [];
    seen.add(t.id);
    return [{ ...t, id: t.id, name, memberIds: strings(t.memberIds), ...(str(leadId) ? { leadId } : {}), mode: MODES.includes(t.mode) ? t.mode : "hub" } as TeamRecord];
  });
}
export function withTeams(team: Team, teams: TeamRecord[]): Team {
  const { teams: _old, ...rest } = team;
  return teams.length ? { ...rest, teams } : rest;
}

/**
 * Reads a team file (already parsed JSON). Throws TeamFileError with a plain reason when the file must
 * be refused: wrong schema, an id used twice, a manager that does not exist, or a manager cycle.
 */
export function readTeam(raw: unknown): Team {
  if (!isObj(raw)) throw new TeamFileError("This is not a workforce file.");
  if (raw.schema !== SCHEMA) throw new TeamFileError(`This file's schema is ${JSON.stringify(raw.schema ?? null)}; this app reads "${SCHEMA}".`);
  for (const key of ["members", "connectors", "skills", "cards"]) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) throw new TeamFileError(`"${key}" must be a list.`);
  }
  const unique = (what: string, list: Obj[]) => {
    const seen = new Set<string>();
    for (const o of list) {
      if (typeof o.id !== "string" || !o.id) throw new TeamFileError(`A ${what} has no id.`);
      if (seen.has(o.id)) throw new TeamFileError(`The ${what} id ${o.id} is used twice.`);
      seen.add(o.id);
    }
  };
  const rawMembers = objects(raw.members), rawConnectors = objects(raw.connectors), rawSkills = objects(raw.skills), rawCards = objects(raw.cards);
  unique("member", rawMembers);
  unique("connector", rawConnectors);
  unique("skill", rawSkills);
  unique("card", rawCards);
  const company = isObj(raw.company) ? raw.company : {};
  const team: Team = withTeams(withGroups({
    ...raw,
    schema: SCHEMA,
    company: tidyCompany({ ...company, name: str(company.name), mission: str(company.mission), vision: str(company.vision), about: str(company.about) }),
    mode: MODES.includes(raw.mode) ? raw.mode : "hub",
    coordinatorId: typeof raw.coordinatorId === "string" ? raw.coordinatorId : null,
    reviewBeforeDone: bool(raw.reviewBeforeDone, true),
    members: rawMembers.map(readMember),
    connectors: rawConnectors.map((c) => ({ ...c, id: c.id, name: str(c.name), url: str(c.url), enabled: bool(c.enabled, true), updatedAt: str(c.updatedAt) || iso() })),
    skills: rawSkills.map(({ source, ...s }) => ({ ...s, id: s.id, name: str(s.name), description: str(s.description), instructions: str(s.instructions), updatedAt: str(s.updatedAt) || iso(), ...(source === "library" || source === "imported" ? { source } : {}) })),
    cards: rawCards.map(readCard),
  }, readGroups(raw.groups)), readTeams(raw.teams));
  const problem = chartProblem(team.members);
  if (problem) throw new TeamFileError(problem);
  return team;
}

export const parseTeam = (json: string): Team => {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new TeamFileError("This file is not valid JSON.");
  }
  return readTeam(raw);
};

/** The text of workforce.json. Secrets are never part of a team, so there is nothing to strip. */
export const serializeTeam = (team: Team) =>
  JSON.stringify({ ...withTeams(withGroups(team, team.groups ?? []), team.teams ?? []), company: tidyCompany(team.company), members: team.members.map(tidyMember) }, null, 2) + "\n";

/** Adds a note to a member's memory: oldest first, at most 100, the oldest dropped. Null when the note is empty. */
export function addMemory(team: Team, memberId: string, text: unknown, at: string): { team: Team; note: MemoryNote } | null {
  const note = { at, text: cleanNote(text) };
  if (!note.text || !team.members.some((m) => m.id === memberId)) return null;
  return { note, team: { ...team, members: team.members.map((m) => (m.id === memberId ? { ...m, memory: [...(m.memory ?? []), note].slice(-MEMORY_MAX_NOTES) } : m)) } };
}
/** Removes one note (matched by time and text, so an index that moved cannot delete another), or all when `note` is null. */
export function dropMemory(team: Team, memberId: string, note: MemoryNote | null): Team {
  return {
    ...team,
    members: team.members.map((m) => {
      if (m.id !== memberId) return m;
      const i = note ? (m.memory ?? []).findIndex((n) => n.at === note.at && n.text === note.text) : -1;
      return tidyMember({ ...m, memory: note ? (m.memory ?? []).filter((_, k) => k !== i) : [] });
    }),
  };
}

const label = (m: Member) => m.name || "This member";

/** Null when every manager exists and no one reports to themselves through a chain. */
export function chartProblem(members: Member[]): string | null {
  const byId = new Map(members.map((m) => [m.id, m]));
  for (const m of members) {
    if (m.managerId !== null && !byId.has(m.managerId)) return `${label(m)} reports to a member that is not in the file.`;
  }
  for (const m of members) {
    const seen = new Set([m.id]);
    for (let up = m.managerId; up !== null; up = byId.get(up)!.managerId) {
      if (seen.has(up)) return `${label(m)} would report to themselves through a chain of managers.`;
      seen.add(up);
    }
  }
  return null;
}

export type Edit = { ok: true; team: Team } | { ok: false; error: string };

/** The ids of everyone above a member, up to the top of the chart. */
export function managersAbove(members: Member[], memberId: string): Set<string> {
  const byId = new Map(members.map((m) => [m.id, m]));
  const above = new Set<string>();
  for (let up = byId.get(memberId)?.managerId ?? null; up !== null && !above.has(up); up = byId.get(up)?.managerId ?? null) above.add(up);
  return above;
}

/** Changes who a member reports to. Refused, with the reason, when it would make a loop. */
export function setManager(team: Team, memberId: string, managerId: string | null): Edit {
  const byId = new Map(team.members.map((m) => [m.id, m]));
  const member = byId.get(memberId);
  if (!member) return { ok: false, error: "That member no longer exists." };
  if (managerId !== null) {
    const manager = byId.get(managerId);
    if (!manager) return { ok: false, error: "That manager no longer exists." };
    if (managerId === memberId) return { ok: false, error: `${label(member)} cannot report to themselves.` };
    for (let up = manager.managerId; up !== null; up = byId.get(up)?.managerId ?? null) {
      if (up === memberId) return { ok: false, error: `${label(member)} cannot report to ${label(manager)}, because ${label(manager)} already reports to ${label(member)} (directly or through other managers).` };
    }
  }
  return { ok: true, team: { ...team, members: team.members.map((m) => (m.id === memberId ? { ...m, managerId, updatedAt: iso() } : m)) } };
}

/** Removes a member: its direct reports move to its manager, its cards lose their assignee, and it leaves its teams. */
export function deleteMember(team: Team, memberId: string): Team {
  const gone = team.members.find((m) => m.id === memberId);
  if (!gone) return team;
  const teams = (team.teams ?? []).map(({ leadId, ...t }) => ({ ...t, memberIds: t.memberIds.filter((id) => id !== memberId), ...(leadId && leadId !== memberId ? { leadId } : {}) }));
  return {
    ...withTeams(team, teams),
    coordinatorId: team.coordinatorId === memberId ? null : team.coordinatorId,
    members: team.members.filter((m) => m.id !== memberId).map((m) => (m.managerId === memberId ? { ...m, managerId: gone.managerId, updatedAt: iso() } : m)),
    cards: team.cards.map((c) => (c.assigneeId === memberId ? { ...c, assigneeId: null, updatedAt: iso() } : c)),
  };
}

/** A copy with new ids for the member and its schedules and webhooks (webhook secrets are not copied). */
export function duplicateMember(member: Member): Member {
  return {
    ...member, id: newId(), name: `${member.name} copy`, updatedAt: iso(),
    schedules: member.schedules.map((s) => ({ ...s, id: newId(), lastRunAt: null })),
    webhooks: member.webhooks.map((w) => ({ ...w, id: newId() })),
  };
}

/** The AI agents `setAgentsModel` would change: each agent not already on this provider and model with no effort. Never a human. */
export const agentsOffModel = (team: Team, to: DefaultModel): Member[] =>
  team.members.filter((m) => m.kind === "agent" && (m.model.provider !== to.provider || m.model.model !== to.model || m.model.effort !== ""));

/** Puts every AI agent on one provider and model with effort reset (spec section 12). Humans, and agents already on it, are left exactly as they are. */
export function setAgentsModel(team: Team, to: DefaultModel, at: string = iso()): Team {
  const change = new Set(agentsOffModel(team, to).map((m) => m.id));
  if (!change.size) return team;
  return { ...team, members: team.members.map((m) => (change.has(m.id) ? { ...m, model: { ...m.model, provider: to.provider, model: to.model, effort: "" }, updatedAt: at } : m)) };
}

/** What stops a member from being saved, or null. */
export function memberProblem(m: Member): string | null {
  if (!m.name.trim()) return "Give the member a name.";
  for (const s of m.schedules) {
    const p = scheduleProblem(s);
    if (p) return `Schedule "${s.name || "untitled"}": ${p}`;
  }
  for (const w of m.webhooks) {
    if (w.direction === "out" && !allowedUrl(w.url)) return `Webhook "${w.name || "untitled"}": the URL must start with https:// (http://localhost and http://127.0.0.1 are allowed for testing).`;
  }
  return null;
}

/** https:// anywhere, or plain http:// to this PC only. Used for webhooks, connectors and provider base URLs. */
export function allowedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.username || u.password) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

export const enabledAgent = (m: Member | undefined): m is Member => !!m && m.enabled && m.kind === "agent";

/** The member tasks go to: the chosen one, else the first enabled agent at the top of the chart. */
export function coordinator(team: Team): Member | null {
  const chosen = team.members.find((m) => m.id === team.coordinatorId);
  if (enabledAgent(chosen)) return chosen;
  const agents = team.members.filter(enabledAgent);
  const byId = new Map(team.members.map((m) => [m.id, m]));
  return (
    agents.find((m) => m.managerId === null) ??
    // A team whose top is a human (the starter team): the first agent that reports to no other agent.
    agents.find((m) => byId.get(m.managerId!)?.kind !== "agent") ??
    agents[0] ??
    null
  );
}

export const directReports = (team: Team, memberId: string) => team.members.filter((m) => m.managerId === memberId && m.enabled);

/** Finds a member by id or by name (any case) among `pool`. */
export function findMember(pool: Member[], who: string): Member | undefined {
  const key = who.trim().toLowerCase();
  return pool.find((m) => m.id.toLowerCase() === key) ?? pool.find((m) => m.name.trim().toLowerCase() === key);
}

export function findCard(cards: Card[], ref: string): Card | undefined {
  const key = ref.trim().toLowerCase();
  return cards.find((c) => c.id.toLowerCase() === key) ?? cards.find((c) => id8(c.id).toLowerCase() === key);
}

const MAX_CARDS = 300;
/** Keeps at most 300 cards: the oldest finished cards go first, then the oldest that are not running. */
export function capCards(cards: Card[]): Card[] {
  if (cards.length <= MAX_CARDS) return cards;
  const oldest = (a: Card, b: Card) => a.createdAt.localeCompare(b.createdAt);
  const drop = new Set<string>();
  const order = [...cards.filter((c) => c.status === "done").sort(oldest), ...cards.filter((c) => c.status !== "done" && c.status !== "running").sort(oldest)];
  for (const c of order) {
    if (cards.length - drop.size <= MAX_CARDS) break;
    drop.add(c.id);
  }
  return cards.filter((c) => !drop.has(c.id));
}

export const withCards = (team: Team, cards: Card[]): Team => ({ ...team, cards: capCards(cards) });
export const addCard = (team: Team, card: Card): Team => withCards(team, [...team.cards, card]);
export const patchCard = (team: Team, id: string, patch: Partial<Card>): Team =>
  withCards(team, team.cards.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: iso() } : c)));
export const commentCard = (team: Team, id: string, by: string, text: string, patch: Partial<Card> = {}): Team =>
  withCards(team, team.cards.map((c) => (c.id === id ? { ...c, ...patch, comments: [...c.comments, { by, at: iso(), text }], updatedAt: iso() } : c)));

export const memberName = (team: Team, id: string | null) => (id === "admin" ? "Admin" : team.members.find((m) => m.id === id)?.name ?? "");

/** A card the way an agent reads it: title, detail, comments. */
export function cardText(team: Team, card: Card): string {
  const lines = [`Card ${id8(card.id)}: ${card.title}`];
  if (card.detail.trim()) lines.push(card.detail.trim());
  if (card.comments.length) {
    lines.push("", "Comments:");
    for (const c of card.comments) lines.push(`- ${memberName(team, c.by) || c.by} (${c.at}): ${c.text}`);
  }
  return lines.join("\n");
}

export const RESULT_MAX = 8000;
export const cardResult = (text: string) => cut(text, RESULT_MAX);
export const isStatus = (s: unknown): s is CardStatus => STATUSES.includes(s as CardStatus);

/** The 4.0 starter team (spec section 7). The app now offers `companyTeam` (templates.ts); the tests still build on this one. */
export function starterTeam(base: Team = emptyTeam()): Team {
  const you = newMember("human", { name: "You", role: "Owner" });
  const atlas = newMember("agent", {
    name: "Atlas", role: "Coordinator", managerId: you.id,
    systemPrompt: "You run the team's work for the owner: break each request into clear parts and give each part to the team member best suited to it. Check what comes back, fix gaps yourself, and reply with one complete, plainly written result.",
  });
  const nova = newMember("agent", {
    name: "Nova", role: "Researcher", managerId: atlas.id,
    systemPrompt: "You find and check the facts the team needs, and you say where each one came from. When something cannot be confirmed, say so plainly instead of guessing.",
  });
  const quill = newMember("agent", {
    name: "Quill", role: "Writer", managerId: atlas.id,
    systemPrompt: "You turn notes and findings into clear, well-organised writing in the tone the reader expects. Keep it short, lead with the point, and never invent facts you were not given.",
  });
  return { ...base, coordinatorId: atlas.id, members: [...base.members, you, atlas, nova, quill] };
}
