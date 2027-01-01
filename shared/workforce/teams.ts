// Teams (spec section 18): the whole company, one per department or branch of the org chart, and the ones a
// person makes. Only a person's choices are stored; the members of the chart's own teams are worked out here.
import { ableToLead, cleanName, coordinator, enabledAgent, withTeams, type Edit } from "./team";
import { MODES, type Member, type Mode, type Team, type TeamRecord } from "./types";

/** The id of the whole company. A run or a card for it has no `teamId`. */
export const EVERYONE = "";
export interface Crew {
  id: string; name: string; kind: "everyone" | "department" | "branch" | "own";
  /** In member order. */
  members: Member[];
  /** The agent that gets the team's tasks. Null when it has no enabled agent. */
  lead: Member | null;
  mode: Mode;
}

const DEPT = "dept:", BRANCH = "branch:";
/** A record of one of the chart's own teams: only its lead and structure count. */
const isDefault = (id: string) => id.startsWith(DEPT) || id.startsWith(BRANCH);
/** The person at the top of the chart. Null in a company of AI agents only. */
const ceoOf = (team: Team) => team.members.find((m) => m.kind === "human" && m.managerId === null) ?? null;

/** A member and its managers, nearest first. */
function upFrom(team: Team, member: Member): Member[] {
  const line: Member[] = [];
  for (let m: Member | undefined = member; m && !line.includes(m); m = team.members.find((x) => x.id === line.at(-1)!.managerId)) line.push(m);
  return line;
}

/** The department a member works in: its own, else that of its nearest manager below the CEO who has one. */
export function departmentOf(team: Team, member: Member): string {
  const ceo = ceoOf(team);
  return upFrom(team, member).filter((m) => m === member || m.id !== ceo?.id).map((m) => cleanName(m.department)).find(Boolean) ?? "";
}
/** The departments in use, as first written. */
export function departments(team: Team): string[] {
  const all = new Map<string, string>();
  for (const name of team.members.map((m) => cleanName(m.department))) if (name && !all.has(name.toLowerCase())) all.set(name.toLowerCase(), name);
  return [...all.values()];
}

/** The highest in the chart, then the first in member order. */
function highest(team: Team, members: Member[]): Member | null {
  const depth = new Map(members.map((m) => [m.id, upFrom(team, m).length]));
  return [...members].sort((a, b) => depth.get(a.id)! - depth.get(b.id)!)[0] ?? null;
}
function leadOf(team: Team, members: Member[], chosen?: string): Member | null {
  const agents = members.filter(enabledAgent);
  return agents.find((m) => m.id === chosen) ?? highest(team, ableToLead(agents));
}
/** Who gets a card of a team without an enabled agent. */
export const firstPerson = (team: Team, crew: Crew) => highest(team, crew.members.filter((m) => m.kind === "human"));

const everyone = (team: Team): Crew => ({ id: EVERYONE, name: "Everyone", kind: "everyone", members: team.members, lead: coordinator(team), mode: team.mode });

/** Everyone, then departments and branches in member order, then a person's own. */
export function allCrews(team: Team): Crew[] {
  const ceo = ceoOf(team), records = team.teams ?? [];
  const found = new Map<string, { name: string; kind: Crew["kind"]; ids: Set<string> }>();
  for (const m of team.members) {
    if (m.id === ceo?.id) continue;
    const department = departmentOf(team, m);
    const top = upFrom(team, m).filter((x) => x.id !== ceo?.id).at(-1)!;
    const id = department ? DEPT + department.toLowerCase() : BRANCH + top.id;
    if (!found.has(id)) found.set(id, { name: department || `${top.name}'s team`, kind: department ? "department" : "branch", ids: new Set() });
    found.get(id)!.ids.add(m.id);
  }
  // The CEO joins its department only when it is not alone there.
  if (ceo) found.get(DEPT + cleanName(ceo.department).toLowerCase())?.ids.add(ceo.id);
  const crews = [...found].map(([id, { name, kind, ids }]): Crew => {
    const members = team.members.filter((m) => ids.has(m.id)), record = records.find((r) => r.id === id);
    return { id, name, kind, members, lead: leadOf(team, members, record?.leadId), mode: record?.mode ?? "hub" };
  }).filter((c) => c.kind === "department" || (c.members.length > 1 && c.members.length < team.members.length && c.members.some((m) => m.kind === "agent")));
  const own = records.filter((r) => !isDefault(r.id)).map((r): Crew => {
    const members = team.members.filter((m) => r.memberIds.includes(m.id));
    return { id: r.id, name: r.name, kind: "own", members, lead: leadOf(team, members, r.leadId), mode: r.mode };
  });
  return [everyone(team), ...crews, ...own];
}

/** The team with this id. None, or one that is gone, is Everyone. */
export const crewById = (team: Team, id: string | null | undefined): Crew => (id && allCrews(team).find((c) => c.id === id)) || everyone(team);
/** The team whose memory a task reads (spec section 20): the task's team; for a task of Everyone, the agent's department, if it has one. */
export function memoryCrew(team: Team, member: Member, crew: Crew): Crew | null {
  if (crew.id !== EVERYONE) return crew;
  const department = departmentOf(team, member);
  return (department && allCrews(team).find((c) => c.id === DEPT + department.toLowerCase())) || null;
}
/** What a run or a card stores. */
export const teamField = (crew: Crew) => (crew.id === EVERYONE ? {} : { teamId: crew.id });

/** Who a member may hand work to in a task of this team. */
export function reachable(member: Member, crew: Crew, mode: Mode): Member[] {
  const others = crew.members.filter((m) => m.enabled && m.id !== member.id);
  if (mode === "a2a") return others;
  if (mode === "kanban") return [];
  return crew.id !== EVERYONE && crew.lead?.id === member.id ? others : others.filter((m) => m.managerId === member.id);
}

export interface Route { crew: Crew; mode: Mode; /** It becomes a card, not a run. */ board: boolean; /** Who gets it. Null on the board: the lead assigns it. */ to: Member | null; problem: string | null }
/** Where a task goes: its team, structure (the team's own unless picked for this task) and first member. */
export function routeTask(team: Team, task: { teamId?: string; mode?: Mode; memberId?: string }): Route {
  const crew = crewById(team, task.teamId), mode = task.mode ?? crew.mode;
  const picked = crew.members.find((m) => m.id === task.memberId && m.enabled);
  // A team of people works from the board, whatever its structure.
  if (crew.id !== EVERYONE && !crew.lead) {
    const to = picked ?? firstPerson(team, crew);
    return { crew, mode, board: true, to, problem: to ? null : `No one on ${crew.name} can take a task. Switch an agent on, or add someone.` };
  }
  if (mode === "kanban") return { crew, mode, board: true, to: picked ?? null, problem: null };
  const to = mode === "a2a" && enabledAgent(picked) ? picked : crew.lead;
  return { crew, mode, board: false, to, problem: to ? null : "Add an agent and switch it on before giving the team a task." };
}

/** Makes a person's own team, or changes it. */
export function saveTeam(team: Team, record: TeamRecord): Edit {
  const name = cleanName(record.name), all = team.teams ?? [];
  if (!record.id || record.id.length > 64 || isDefault(record.id)) return { ok: false, error: "That team could not be saved." };
  if (!name) return { ok: false, error: "Give the team a name." };
  const memberIds = team.members.map((m) => m.id).filter((id) => record.memberIds.includes(id));
  if (!memberIds.length) return { ok: false, error: "Choose at least one member." };
  if (allCrews(team).some((c) => c.id !== record.id && c.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `There is already a team called ${name}.` };
  const { leadId: _lead, ...old } = all.find((r) => r.id === record.id) ?? {} as Partial<TeamRecord>;
  const next: TeamRecord = { ...old, id: record.id, name, memberIds, ...(record.leadId && memberIds.includes(record.leadId) ? { leadId: record.leadId } : {}), mode: MODES.includes(record.mode) ? record.mode : "hub" };
  return { ok: true, team: withTeams(team, all.some((r) => r.id === next.id) ? all.map((r) => (r.id === next.id ? next : r)) : [...all, next]) };
}

/** The structure or lead (null: the highest in the chart) of any team. Everyone's are the file's own. */
export function setTeam(team: Team, id: string, patch: { mode?: Mode; leadId?: string | null }): Edit {
  if (patch.mode !== undefined && !MODES.includes(patch.mode)) return { ok: false, error: "That structure is not known." };
  const crew = allCrews(team).find((c) => c.id === id);
  if (!crew) return { ok: false, error: "That team no longer exists." };
  if (patch.leadId && !crew.members.some((m) => m.id === patch.leadId && m.kind === "agent")) return { ok: false, error: "The lead must be an agent on the team." };
  if (crew.id === EVERYONE) return { ok: true, team: { ...team, ...(patch.mode ? { mode: patch.mode } : {}), ...(patch.leadId !== undefined ? { coordinatorId: patch.leadId } : {}) } };
  const all = team.teams ?? [];
  const { leadId, ...rest } = all.find((r) => r.id === id) ?? { id, name: crew.name, memberIds: [], mode: crew.mode } as TeamRecord;
  const lead = patch.leadId === undefined ? leadId : patch.leadId;
  const next: TeamRecord = { ...rest, ...(lead ? { leadId: lead } : {}), mode: patch.mode ?? rest.mode };
  return { ok: true, team: withTeams(team, all.some((r) => r.id === id) ? all.map((r) => (r.id === id ? next : r)) : [...all, next]) };
}

/** Removes a person's own team. Its cards stay on the board, for Everyone. */
export const deleteTeam = (team: Team, id: string): Team => withTeams(team, (team.teams ?? []).filter((r) => r.id !== id || isDefault(id)));
