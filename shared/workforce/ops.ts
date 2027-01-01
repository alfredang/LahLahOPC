// Every change the admin can make to the team from the window, as one checked operation.
// The window sends an operation; the main process applies it to the team it holds, so a change made
// by an agent a moment earlier (a new card, a schedule's last run) is never overwritten.
import { setDefault } from "./defaults";
import { addStarters, bringIn, duplicatePrompt, jobPrompts, savePrompt, withPrompts, type Prompt } from "./prompts";
import { ACCOUNT_SCHEME, isAccount } from "./accounts";
import { TYPE_NAME_FIRST, takesAccount } from "./agentAccounts";
import { tellingOf } from "./telling";
import { isProgram } from "./program";
import {
  INSTRUCTIONS_FULL, formerNames, addCard, addMemory, allowedUrl, ceoOf, cleanName, commentCard, coordinator, deleteGroup, deleteMember, dropMemory, dropOnTop, editMemory, groupsOf, keepPersonOnTop, isStatus, keepMemory, memberProblem, memoryOf, newCard, newProject, projectById, projectField, setAgentsModel, setManager, tidyProject, withCards, withGroups, withLevels, cleanGoal, withLadders, isNewTeam, withSample, type Edit, tidyMember, tidyAccounts,
  readNote, withMemory,
} from "./team";
import { EVERYONE, allCrews, deleteTeam, saveTeam, setTeam } from "./teams";
import { scheduleProblem } from "./schedule";
import { put, placeOf } from "./allowList";
import { MEMORY_FULL, putBack } from "./memoryTidy";
import { KEPT_FULL, MEMORY_MONTHS_MAX, STILL_KEPT, changeRules, pruneMemory } from "./memoryRules";
import { dropLoop } from "./goalLoop";
import { changedTraining, trainingOf } from "./retraining";
import { NOTE_COLORS, cleanCeoNote, newNotePlace } from "./notes";
import { ONTOLOGY_MAX, ONTOLOGY_TEXT_MAX, cleanPageText, cleanTitle, withOntology } from "./ontology";
import { companyTeam, memberFromTemplate, roleTemplate, sampleCompany, sampleInfo } from "./templates";
import { runnerOf } from "./subscriptions";
import { planImport, type MemoryEntry } from "./memoryFile";
import { ABOUT_MAX, INSTRUCTION_MAX, PARTS, REVENUE_MAX, MODES, SOUL_MAX, VISION_MAX, cut, iso, newAgentModel, readDefaultModel, CEO_NOTES_MAX, GOALS_MAX, type Card, type CardStatus, type CeoNote, type NoteColor, type OntologyPage, type Connector, type Goal, type DefaultModel, type Group, type Keeper, type Member, type MemoryNote, type Project, type Schedule, type Skill, type Mode, type Team, type TeamRecord } from "./types";

export type TeamOp =
  | { type: "settings"; patch: Partial<Pick<Team, "company" | "mode" | "coordinatorId" | "reviewBeforeDone">> }
  /** A new company's first team: you as the CEO at the top, then a chief of staff and four agents. */
  | { type: "team.start" }
  /** A sample company for learners (`sample` is its id). Over an existing team only with `replace`. */
  | { type: "team.sample"; sample: string; replace?: boolean }
  /** Under `managerId` when given (null is the top of the chart), else under the coordinator. */
  | { type: "member.template"; template: string; managerId?: string | null }
  /** "Use this model for all AI agents": every agent goes to this provider and model, effort reset. Humans are not touched. */
  | { type: "members.model"; model: DefaultModel; /** What they run on. Left out: each agent keeps its own. */ runner?: string }
  /** For an agent, the CEO (whose memory is the handbook), a project or a team. `kind: "instruction"` makes it a standing instruction. */
  | { type: "memory.add"; id: Keeper; text: string; kind?: "instruction"; why?: string; section?: string }
  /** Changes one entry where it is. */
  | { type: "memory.edit"; id: Keeper; note: MemoryNote; text: string; kind?: "instruction"; why?: string; section?: string }
  /** `note: null` clears the whole memory of that member, project or team, but for its kept entries. */
  | { type: "memory.drop"; id: Keeper; note: MemoryNote | null }
  /** Delete all memory (spec section 68): every entry of an agent's own memory, the kept ones too. */
  | { type: "memory.deleteAll"; id: string }
  /** The entries of a memory.md (spec section 48): each is added as the owner's own; one that is there already is left out. */
  | { type: "memory.import"; id: Keeper; entries: MemoryEntry[] }
  /** Keeps an entry for good, or no longer (spec section 56). */
  | { type: "memory.keep"; id: Keeper; note: MemoryNote; keep: boolean }
  /** How long entries are kept and the CEO's own rules, for the company (`id: null`) or one agent. What is not given stays; an agent's `months: null` is the company's time. Entries whose time has ended go at once. */
  | { type: "memory.rules"; id: string | null; months?: number | null; text?: string; /** The daily tidy of section 67, for the company (`id` null). */ tidy?: boolean }
  /** An entry the daily tidy took out is added again as it was (spec section 67). */
  | { type: "memory.putBack"; id: Keeper; note: MemoryNote }
  /** Adds a project, or changes its name and what it is about. Its memory and whether it is archived stay. */
  | { type: "project.save"; project: Pick<Project, "id" | "name" | "about" | "goal"> }
  /** Company goals (spec section 24). Adds one, or renames the one with this id: its projects follow the new name. */
  | { type: "goal.save"; goal: Pick<Goal, "id" | "name"> }
  | { type: "goal.achieve"; id: string; achieved: boolean }
  /** Its projects stay, and serve no goal. */
  | { type: "goal.delete"; id: string }
  /** The Prompt Library (spec section 75). Adds a template, or changes the one with this id. */
  | { type: "prompt.save"; prompt: Pick<Prompt, "id" | "title" | "text" | "about" | "group" | "to"> }
  | { type: "prompt.delete"; id: string }
  /** A copy directly after it, with the id `newId`. */
  | { type: "prompt.duplicate"; id: string; newId: string }
  /** The starter templates: once for a library that never had them; `again` adds the ones whose ids it does not have. */
  | { type: "prompt.starters"; again?: boolean }
  /** One template from each scheduled job of the team that an agent does. A job is only read. */
  | { type: "prompt.bringIn" }
  /** The CEO's own notes (spec section 24). Adds one, or changes the text of the one with this id. */
  | { type: "note.save"; note: Pick<CeoNote, "id" | "text"> }
  | { type: "note.color"; id: string; color: NoteColor }
  /** Where its top left corner is on the board, never below 0. */
  | { type: "note.move"; id: string; x: number; y: number }
  | { type: "note.delete"; id: string }
  /** Undo of a delete: the note goes back where it was in the list. */
  | { type: "note.restore"; note: CeoNote; index: number }
  /** The Company Ontology (spec section 26). Adds a page, or changes the one with this id. */
  | { type: "ontology.save"; page: Pick<OntologyPage, "id" | "title" | "text"> }
  | { type: "ontology.delete"; id: string }
  /** The monthly re-training of the agents (spec section 79): on or off, and its day of the month. */
  | { type: "training.save"; on?: boolean; day?: number }
  /** An archived project is not offered for new work. */
  | { type: "project.archive"; id: string; archived: boolean }
  /** Who the project is assigned to (spec section 34): one team, or one agent or person, or with neither no one. */
  | { type: "project.assign"; id: string; teamId?: string; memberId?: string }
  /** Its cards, runs and jobs stay, without a project. */
  | { type: "project.delete"; id: string }
  | { type: "member.save"; member: Member }
  /** Gives an agent an account of its own for a connector, or with `null` takes it away (spec section 54). The connector is switched on for the agent. */
  | { type: "member.account"; id: string; connectorId: string; account: string | null }
  | { type: "member.delete"; id: string }
  /** Puts a tool or a skill on the company's defaults, or takes it off (spec section 69). */
  | { type: "defaults.set"; list: "connectorIds" | "builtinTools" | "skillIds"; id: string; on: boolean }
  | { type: "member.manager"; id: string; managerId: string | null }
  /** Dropped on the top strip of the chart: a person goes to the top, an agent reports to the CEO. */
  | { type: "member.top"; id: string }
  /** `groupId: null` takes the member out of its group. */
  | { type: "member.group"; id: string; groupId: string | null }
  /** Makes a group, or renames the one with this id. A group's kind never changes. */
  | { type: "group.save"; group: Group }
  /** The group's members stay on the team. */
  | { type: "group.delete"; id: string }
  /** Makes a person's own team, or changes it. */
  | { type: "teams.save"; team: TeamRecord }
  /** The structure or lead of any team, the whole company's (id "") included. */
  | { type: "teams.set"; id: string; patch: { mode?: Mode; leadId?: string | null } }
  | { type: "teams.delete"; id: string }
  /** Adds or changes one scheduled job. A job that another agent had moves to `memberId`. */
  | { type: "schedule.save"; memberId: string; schedule: Schedule }
  | { type: "schedule.delete"; id: string }
  | { type: "connector.save"; connector: Connector }
  | { type: "connector.delete"; id: string }
  | { type: "skill.save"; skill: Skill }
  | { type: "skill.delete"; id: string }
  | { type: "card.save"; card: Card }
  | { type: "card.move"; id: string; status: CardStatus }
  | { type: "card.comment"; id: string; text: string }
  | { type: "card.delete"; id: string };

const fail = (error: string): Edit => ({ ok: false, error });
const done = (team: Team): Edit => ({ ok: true, team });
const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 64;

/** `deviceDefault` is this device's default model (spec section 12): the agents an operation creates start on it. */
/** The operations that make agents themselves. An agent saved from the editor keeps what the editor chose. */
const MAKES_AGENTS: TeamOp["type"][] = ["team.start", "team.sample", "member.template"];

/** `deviceRunner` is what a new agent runs on, on this device (spec section 15). */
export function applyOp(team: Team, op: TeamOp, deviceDefault: DefaultModel | null = null, deviceRunner = "api"): Edit {
  const result = change(team, op, deviceDefault);
  if (!result.ok) return result;
  let next = result.team;
  const runner = runnerOf(deviceRunner);
  if (runner !== "api" && MAKES_AGENTS.includes(op.type)) {
    const before = new Set(team.members.map((m) => m.id));
    next = { ...next, members: next.members.map((m) => (m.kind === "agent" && !before.has(m.id) ? { ...m, runner } : m)) };
  }
  // After every change a team with agents has a person at the top (spec section 16).
  return done(keepPersonOnTop(next));
}

/** Whose memory the owner may write: an agent's own, the CEO's (the handbook), a project's, and that of any team but Everyone, whose memory is the handbook. */
function keepsMemory(team: Team, id: Keeper): boolean {
  if (typeof id === "string") return team.members.some((m) => m.id === id && (m.kind === "agent" || m.id === ceoOf(team)?.id));
  if (id && typeof id === "object" && "project" in id) return !!projectById(team, id.project);
  return !!id && typeof id === "object" && typeof id.team === "string" && id.team !== EVERYONE && allCrews(team).some((c) => c.id === id.team);
}
const GONE = "That is no longer there to keep a memory for.";

function change(team: Team, op: TeamOp, deviceDefault: DefaultModel | null): Edit {
  const model = newAgentModel(deviceDefault);
  switch (op.type) {
    case "settings": {
      const next = { ...team };
      const p = op.patch ?? {};
      if (p.company) {
        const { vision: _vision, revenueModel: _revenue, about: _about, ...kept } = team.company;
        const vision = cut(String(p.company.vision ?? ""), VISION_MAX);
        const revenueModel = cut(String(p.company.revenueModel ?? ""), REVENUE_MAX);
        const about = cut(String(p.company.about ?? ""), ABOUT_MAX);
        next.company = { ...kept, name: cut(String(p.company.name ?? ""), 200), mission: cut(String(p.company.mission ?? ""), 2000), ...(vision.trim() ? { vision } : {}), ...(revenueModel.trim() ? { revenueModel } : {}), ...(about.trim() ? { about } : {}) };
      }
      if (p.mode !== undefined) {
        if (!MODES.includes(p.mode)) return fail("That collaboration mode is not known.");
        next.mode = p.mode;
      }
      if (p.coordinatorId !== undefined) {
        if (p.coordinatorId !== null && !team.members.some((m) => m.id === p.coordinatorId && m.kind === "agent")) return fail("The coordinator must be an agent on the team.");
        next.coordinatorId = p.coordinatorId;
      }
      if (p.reviewBeforeDone !== undefined) next.reviewBeforeDone = p.reviewBeforeDone === true;
      return done(next);
    }
    case "team.start":
      // A team that holds only its CEO (after "Clear sample data") is as new as one with no members.
      return team.members.length && !isNewTeam(team) ? fail("A starter team is only offered when there are no members.") : done(companyTeam({ ...team, members: [] }, model));
    case "team.sample": {
      const sample = sampleInfo(op.sample);
      if (!sample) return fail("That sample company is not known.");
      if (op.replace !== true && team.members.length && !isNewTeam(team)) return fail("Your team already has members. Load a sample company from Company Setting ▸ Data to replace them.");
      return done(withSample(sampleCompany(team, sample, iso(), model), sample.id));
    }
    case "member.template": {
      const template = roleTemplate(op.template);
      if (!template) return fail("That template is not known.");
      // An agent is never at the top: with no manager named it reports to the coordinator, else to the CEO.
      const managerId = op.managerId ?? (op.managerId === undefined ? coordinator(team)?.id : undefined) ?? ceoOf(team)?.id ?? null;
      if (managerId !== null && !team.members.some((m) => m.id === managerId)) return fail("That manager no longer exists.");
      return done({ ...team, members: [...team.members, memberFromTemplate(team, template, managerId, model)] });
    }
    case "members.model": {
      const to = readDefaultModel(op.model);
      return to ? done(setAgentsModel(team, to, iso(), op.runner === undefined ? undefined : runnerOf(op.runner))) : fail("Choose a provider and a model first.");
    }
    case "memory.add": {
      if (!keepsMemory(team, op.id)) return fail(typeof op.id === "string" ? "That agent no longer exists." : GONE);
      const saved = addMemory(team, op.id, op.text, iso(), { kind: op.kind === "instruction" ? "instruction" : undefined, why: typeof op.why === "string" ? op.why : "", section: op.section === "preference" || op.section === "commitment" ? op.section : undefined });
      if (saved === "full") return fail(`${INSTRUCTIONS_FULL} Delete one first.`);
      return saved ? done(saved.team) : fail("Write a note first.");
    }
    case "memory.edit": {
      if (!keepsMemory(team, op.id) || !op.note) return fail(typeof op.id === "string" ? "That agent no longer exists." : GONE);
      const saved = editMemory(team, op.id, op.note, op);
      if (saved === "full") return fail(`${INSTRUCTIONS_FULL} Delete one first.`);
      if (saved === "kept") return fail(KEPT_FULL);
      return saved ? done(saved) : fail(String(op.text ?? "").trim() ? "That entry is no longer there." : "Write a note first.");
    }
    case "memory.import": {
      const memory = memoryOf(team, op.id);
      if (!memory || !keepsMemory(team, op.id)) return fail(typeof op.id === "string" ? "That agent no longer exists." : GONE);
      if (!Array.isArray(op.entries) || op.entries.length > 2000) return fail("That file could not be read.");
      let next = team;
      for (const e of planImport(memory, op.entries.filter((x) => x && typeof x.text === "string" && (PARTS as readonly string[]).includes(x.part)), INSTRUCTION_MAX).add) {
        const saved = addMemory(next, op.id, e.text, iso(), { kind: e.part === "instruction" ? "instruction" : undefined, why: typeof e.why === "string" ? e.why : "", section: e.part === "preference" || e.part === "commitment" ? e.part : undefined });
        if (saved && saved !== "full") next = saved.team;
      }
      return done(next);
    }
    case "memory.drop":
      if (op.note && memoryOf(team, op.id)?.some((n) => n.keep && n.at === op.note!.at && n.text === op.note!.text)) return fail(STILL_KEPT);
      return done(dropMemory(team, op.id, op.note ?? null));
    case "memory.deleteAll":
      if (typeof op.id !== "string" || !team.members.some((m) => m.id === op.id && m.kind === "agent")) return fail("That agent no longer exists.");
      return done(withMemory(team, op.id, []));
    case "memory.keep": {
      if (!keepsMemory(team, op.id) || !op.note) return fail(typeof op.id === "string" ? "That agent no longer exists." : GONE);
      const saved = keepMemory(team, op.id, op.note, op.keep === true);
      if (saved === "kept") return fail(KEPT_FULL);
      return saved ? done(saved) : fail("That entry is no longer there.");
    }
    case "memory.rules": {
      if (op.id !== null && !team.members.some((m) => m.id === op.id && m.kind === "agent")) return fail("That agent no longer exists.");
      if (typeof op.months === "number" && !(Number.isInteger(op.months) && op.months >= 0 && op.months <= MEMORY_MONTHS_MAX)) return fail(`Choose a time from 1 to ${MEMORY_MONTHS_MAX} months, or never.`);
      return done(pruneMemory(changeRules(team, op.id, { months: op.months, text: op.text, ...(typeof op.tidy === "boolean" ? { tidy: op.tidy } : {}) }), Date.now()).team);
    }
    case "memory.putBack": {
      const memory = memoryOf(team, op.id);
      if (!memory || !keepsMemory(team, op.id)) return fail(typeof op.id === "string" ? "That agent no longer exists." : GONE);
      const note = readNote(op.note);
      if (!note) return fail("That entry could not be read.");
      const next = putBack(memory, note);
      if (next === "full") return fail(MEMORY_FULL);
      return done(next === memory ? team : withMemory(team, op.id, next));
    }
    case "project.save": {
      const p = op.project;
      if (!p || !validId(p.id)) return fail("That project could not be saved.");
      const name = cleanName(p.name), all = team.projects ?? [];
      if (!name) return fail("Give the project a name.");
      if (all.some((x) => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) return fail(`There is already a project called ${name}.`);
      const old = all.find((x) => x.id === p.id);
      // Without `goal` in the op the project keeps the goal it has.
      const saved = tidyProject({ ...(old ?? newProject()), id: p.id, name, about: typeof p.about === "string" ? p.about : "", goal: typeof p.goal === "string" ? p.goal : old?.goal });
      return done(withLevels(team, upsert(all, saved), team.teamMemory ?? {}));
    }
    case "project.archive": {
      if (!projectById(team, op.id)) return fail("That project no longer exists.");
      return done(withLevels(team, (team.projects ?? []).map((p) => (p.id === op.id ? tidyProject({ ...p, archived: op.archived === true ? true : undefined }) : p)), team.teamMemory ?? {}));
    }
    case "project.assign": {
      const old = projectById(team, op.id);
      if (!old) return fail("That project no longer exists.");
      const teamId = typeof op.teamId === "string" ? op.teamId : "", memberId = teamId || typeof op.memberId !== "string" ? "" : op.memberId;
      if (teamId && !allCrews(team).some((c) => c.id === teamId && c.id !== EVERYONE)) return fail("That team no longer exists.");
      if (memberId && !team.members.some((m) => m.id === memberId)) return fail("That member is no longer on the team.");
      const { teamId: _team, memberId: _member, ...rest } = old;
      const next = tidyProject({ ...rest, ...(teamId ? { teamId } : memberId ? { memberId } : {}) });
      return done(withLevels(team, (team.projects ?? []).map((p) => (p.id === op.id ? next : p)), team.teamMemory ?? {}));
    }
    case "project.delete":
      return done(withLevels(team, (team.projects ?? []).filter((p) => p.id !== op.id), team.teamMemory ?? {}));
    case "goal.save": {
      const g = op.goal;
      if (!g || !validId(g.id)) return fail("That goal could not be saved.");
      const name = cleanGoal(g.name), all = team.goals ?? [];
      if (!name) return fail("Say what the goal is.");
      if (all.some((x) => x.id !== g.id && x.name.toLowerCase() === name.toLowerCase())) return fail("That goal is already there.");
      const old = all.find((x) => x.id === g.id);
      if (!old && all.length >= GOALS_MAX) return fail(`A company can have ${GOALS_MAX} goals.`);
      // A project names its goal, so a renamed goal is renamed on its projects too.
      const projects = old && old.name !== name ? (team.projects ?? []).map((p) => (p.goal === old.name ? { ...p, goal: name } : p)) : team.projects ?? [];
      return done(withLadders(withLevels(team, projects, team.teamMemory ?? {}), upsert(all, { ...(old ?? {}), id: g.id, name }), team.ceoNotes ?? []));
    }
    case "goal.achieve": {
      if (!team.goals?.some((g) => g.id === op.id)) return fail("That goal no longer exists.");
      return done(withLadders(team, team.goals.map((g) => (g.id === op.id ? { ...g, achieved: op.achieved === true ? true : undefined } : g)), team.ceoNotes ?? []));
    }
    case "goal.delete": {
      const gone = team.goals?.find((g) => g.id === op.id);
      if (!gone) return done(team);
      const projects = (team.projects ?? []).map((p) => (p.goal === gone.name ? { ...p, goal: undefined } : p));
      // Its loop goes with it (spec section 36).
      return done(dropLoop(withLadders(withLevels(team, projects, team.teamMemory ?? {}), team.goals!.filter((g) => g.id !== op.id), team.ceoNotes ?? []), op.id));
    }
    case "prompt.save": {
      const p = op.prompt;
      if (!p || !validId(p.id)) return fail("That template could not be saved.");
      const old = (team.prompts ?? []).find((x) => x.id === p.id);
      const saved = savePrompt(team.prompts ?? [], { ...(old ?? {}), id: p.id, title: String(p.title ?? ""), text: String(p.text ?? ""), about: String(p.about ?? ""), group: String(p.group ?? ""), to: String(p.to ?? ""), updatedAt: iso() }, iso());
      return saved.ok ? done(withPrompts(team, saved.prompts)) : fail(saved.error);
    }
    case "prompt.delete":
      return done(withPrompts(team, (team.prompts ?? []).filter((p) => p.id !== op.id)));
    case "prompt.duplicate": {
      if (!validId(op.newId) || team.prompts?.some((p) => p.id === op.newId)) return fail("That template could not be copied.");
      const copied = duplicatePrompt(team.prompts ?? [], op.id, op.newId, iso());
      return copied.ok ? done(withPrompts(team, copied.prompts)) : fail(copied.error);
    }
    case "prompt.starters":
      return done(addStarters(team, op.again === true, iso()).team);
    case "prompt.bringIn":
      return done(withPrompts(team, bringIn(team.prompts ?? [], jobPrompts(team, iso())).prompts));
    case "note.save": {
      const n = op.note;
      if (!n || !validId(n.id)) return fail("That note could not be saved.");
      const text = cleanCeoNote(n.text), all = team.ceoNotes ?? [];
      const old = all.find((x) => x.id === n.id);
      if (!old && all.length >= CEO_NOTES_MAX) return fail(`The board holds ${CEO_NOTES_MAX} notes. Delete one first.`);
      // A new note goes first in the list, and is given the first grid place that no note covers, so the older ones stay put.
      return done(withLadders(team, team.goals ?? [], old ? all.map((x) => (x.id === n.id ? { ...x, text } : x)) : [{ id: n.id, text, at: iso(), ...newNotePlace(all) }, ...all]));
    }
    case "note.color":
    case "note.move": {
      if (!team.ceoNotes?.some((n) => n.id === op.id)) return fail("That note no longer exists.");
      if (op.type === "note.color" && !(op.color in NOTE_COLORS)) return fail("Choose one of the six colours.");
      if (op.type === "note.move" && !(Number.isFinite(op.x) && Number.isFinite(op.y))) return fail("That note could not be moved.");
      const patch = op.type === "note.color" ? { color: op.color } : { x: op.x, y: op.y };
      return done(withLadders(team, team.goals ?? [], team.ceoNotes.map((n) => (n.id === op.id ? { ...n, ...patch } : n))));
    }
    case "note.delete":
      return done(withLadders(team, team.goals ?? [], (team.ceoNotes ?? []).filter((n) => n.id !== op.id)));
    case "note.restore": {
      const n = op.note, all = team.ceoNotes ?? [];
      if (!n || !validId(n.id) || typeof n.text !== "string") return fail("That note could not be put back.");
      if (all.some((x) => x.id === n.id)) return done(team);
      if (all.length >= CEO_NOTES_MAX) return fail(`The board holds ${CEO_NOTES_MAX} notes. Delete one first.`);
      const at = Math.min(Math.max(0, Math.round(Number(op.index) || 0)), all.length);
      return done(withLadders(team, team.goals ?? [], [...all.slice(0, at), { ...n, at: typeof n.at === "string" && n.at ? n.at : iso() }, ...all.slice(at)]));
    }
    case "ontology.save": {
      const p = op.page;
      if (!p || !validId(p.id)) return fail("That page could not be saved.");
      const title = cleanTitle(p.title), all = team.ontology ?? [];
      if (!title) return fail("Give the page a title.");
      if (typeof p.text === "string" && p.text.length > ONTOLOGY_TEXT_MAX) return fail(`A page holds ${ONTOLOGY_TEXT_MAX.toLocaleString("en")} characters. This one has ${p.text.length.toLocaleString("en")}.`);
      if (all.some((x) => x.id !== p.id && x.title.toLowerCase() === title.toLowerCase())) return fail("A page with that title is already there.");
      if (!all.some((x) => x.id === p.id) && all.length >= ONTOLOGY_MAX) return fail(`The ontology holds ${ONTOLOGY_MAX} pages. Delete one first.`);
      return done(withOntology(team, upsert(all, { id: p.id, title, text: cleanPageText(p.text), updatedAt: iso() })));
    }
    case "ontology.delete":
      return done(withOntology(team, (team.ontology ?? []).filter((p) => p.id !== op.id)));
    case "training.save":
      return done({ ...team, ontologyTraining: changedTraining(trainingOf(team), { ...(typeof op.on === "boolean" ? { on: op.on } : {}), ...(typeof op.day === "number" ? { day: op.day } : {}) }, iso()) });
    case "member.save": {
      const m = op.member;
      if (!m || !validId(m.id)) return fail("That member could not be saved.");
      const problem = memberProblem(m);
      if (problem) return fail(problem);
      const old = team.members.find((x) => x.id === m.id);
      // A schedule may have fired while the editor was open: keep the later "last run".
      const schedules = m.schedules.map((s) => {
        const before = old?.schedules.find((x) => x.id === s.id)?.lastRunAt ?? null;
        return before && (!s.lastRunAt || before > s.lastRunAt) ? { ...s, lastRunAt: before } : s;
      });
      // Memory is the main process's to keep: an agent may have saved a note while the editor was open.
      const { soul: _soul, memory: _memory, onboardedAt, onboardingNote, trainedAt, trainingNote, memoryRules, knowledge, groupId, department, learns, memoryOff, ...rest } = m;
      const soul = cut(typeof m.soul === "string" ? m.soul : "", SOUL_MAX);
      // So may a skill have been learned: it is on the agent's list until it is deleted or switched off (spec section 56).
      const learnt = old ? old.skillIds.filter((id) => placeOf(m, "skillIds", id) === "gone" && team.skills.some((s) => s.id === id && s.learnedBy === m.id)) : [];
      // So is the confirmation: the agent may have finished its onboarding while the editor was open (spec section 29).
      const standing = old ?? { onboardedAt, onboardingNote, trainedAt, trainingNote };
      const saved: Member = tidyMember({
        ...rest, ...(standing.onboardedAt ? { onboardedAt: standing.onboardedAt, ...(standing.onboardingNote ? { onboardingNote: standing.onboardingNote } : {}) } : {}),
        ...(standing.trainedAt ? { trainedAt: standing.trainedAt, ...(standing.trainingNote ? { trainingNote: standing.trainingNote } : {}) } : {}), badge: old?.badge, name: m.name.trim(), formerly: m.kind === "agent" ? formerNames(m.name.trim(), old) : undefined, schedules, skillIds: [...m.skillIds, ...learnt], managerId: old ? old.managerId : null, updatedAt: iso(),
        ...(m.kind === "agent" && soul.trim() ? { soul } : {}), ...(m.kind === "agent" && Array.isArray(knowledge) ? { knowledge } : {}), ...(old?.memory?.length ? { memory: old.memory } : {}), memoryRules: old ? old.memoryRules : memoryRules, ...(m.kind === "agent" && learns === false ? { learns } : {}), ...(m.kind === "agent" && memoryOff === true ? { memoryOff } : {}),
        ...(groupId && groupsOf(team, m.kind).some((g) => g.id === groupId) ? { groupId } : {}),
        ...(cleanName(department) ? { department: cleanName(department) } : {}),
      });
      const next = tidyAccounts({ ...team, members: upsert(team.members, saved) });
      // The manager goes through the same check as a drag on the org chart.
      return m.managerId === saved.managerId ? done(next) : setManager(next, m.id, m.managerId);
    }
    case "member.account": {
      const m = team.members.find((x) => x.id === op.id), connector = team.connectors.find((c) => c.id === op.connectorId);
      if (!m || m.kind !== "agent") return fail("That agent no longer exists.");
      if (!connector) return fail("That connector no longer exists.");
      const { accounts = {}, ...rest } = m;
      const { [connector.id]: _old, ...others } = accounts;
      if (op.account === null) return done({ ...team, members: upsert(team.members, tidyMember({ ...rest, accounts: others, updatedAt: iso() })) });
      const name = typeof op.account === "string" ? op.account.trim() : "";
      if (!takesAccount(connector)) return fail(`${connector.name} comes from an AI account, so an agent cannot have an account of its own for it.`);
      if (!name) return fail(TYPE_NAME_FIRST);
      const connectorIds = m.connectorIds.includes(connector.id) ? m.connectorIds : [...m.connectorIds, connector.id];
      return done(tidyAccounts({ ...team, members: upsert(team.members, tidyMember({ ...rest, connectorIds, accounts: { ...others, [connector.id]: name }, updatedAt: iso() })) }));
    }
    case "defaults.set": {
      const known = op.list === "connectorIds" ? team.connectors.some((c) => c.id === op.id) : op.list === "skillIds" ? team.skills.some((s) => s.id === op.id) : op.list === "builtinTools" && (op.id === "planner" || op.id === "board");
      if (!known) return fail("That is not one of the company's tools or skills.");
      return done(setDefault(team, op.list, op.id, op.on === true, iso()));
    }
    case "member.delete":
      return done(deleteMember(team, op.id));
    case "member.manager":
      return setManager(team, op.id, op.managerId);
    case "member.top":
      return dropOnTop(team, op.id);
    case "member.group": {
      const m = team.members.find((x) => x.id === op.id);
      if (!m) return fail("That member no longer exists.");
      if (op.groupId !== null && !groupsOf(team, m.kind).some((g) => g.id === op.groupId)) return fail("That group no longer exists.");
      const { groupId: _groupId, ...rest } = m;
      const moved: Member = { ...rest, ...(op.groupId ? { groupId: op.groupId } : {}), updatedAt: iso() };
      return done({ ...team, members: upsert(team.members, moved) });
    }
    case "group.save": {
      const g = op.group;
      if (!g || !validId(g.id) || (g.kind !== "agent" && g.kind !== "human")) return fail("That group could not be saved.");
      const name = cut(String(g.name ?? "").replace(/\s+/g, " ").trim(), 80);
      if (!name) return fail("Give the group a name.");
      const all = team.groups ?? [];
      const old = all.find((x) => x.id === g.id);
      const kind = old?.kind ?? g.kind;
      if (all.some((x) => x.id !== g.id && x.kind === kind && x.name.toLowerCase() === name.toLowerCase())) return fail(`There is already a group called ${name}.`);
      return done(withGroups(team, upsert(all, { ...old, id: g.id, name, kind })));
    }
    case "group.delete":
      return done(deleteGroup(team, op.id));
    case "teams.save":
      return op.team && typeof op.team.id === "string" && Array.isArray(op.team.memberIds) ? saveTeam(team, op.team) : fail("That team could not be saved.");
    case "teams.set":
      return setTeam(team, op.id, op.patch ?? {});
    case "teams.delete":
      return done(deleteTeam(team, op.id));
    case "schedule.save": {
      const s = op.schedule;
      const agent = team.members.find((m) => m.id === op.memberId);
      if (!agent || agent.kind !== "agent") return fail("Choose the agent that does this job.");
      if (!s || !validId(s.id)) return fail("That job could not be saved.");
      const problem = scheduleProblem(s);
      if (problem) return fail(`Not ready: ${problem}`);
      // It may have fired while the editor was open: keep the later "last run".
      const was = team.members.flatMap((m) => m.schedules).find((x) => x.id === s.id);
      const before = was?.lastRunAt ?? null;
      const { projectId, changedAt: _changed, tells, ...job } = s;
      // "Workflow updated" is when its instructions or its times last changed (spec section 27).
      const same = was && was.prompt === s.prompt && was.kind === s.kind && was.everyMinutes === s.everyMinutes && was.time === s.time && was.cron === s.cron && was.weekdays.join() === s.weekdays.join();
      const changedAt = same ? was.changedAt : iso();
      const saved: Schedule = { ...job, name: s.name.trim(), lastRunAt: before && (!s.lastRunAt || before > s.lastRunAt) ? before : s.lastRunAt, ...projectField(team, projectId), ...(changedAt ? { changedAt } : {}), ...(tellingOf({ tells }) !== "everything" ? { tells } : {}) };
      return done({
        ...team,
        members: team.members.map((m) => {
          if (m.id === agent.id) return { ...m, schedules: upsert(m.schedules, saved), updatedAt: iso() };
          return m.schedules.some((x) => x.id === s.id) ? { ...m, schedules: m.schedules.filter((x) => x.id !== s.id), updatedAt: iso() } : m;
        }),
      });
    }
    case "schedule.delete":
      return done({ ...team, members: team.members.map((m) => (m.schedules.some((x) => x.id === op.id) ? { ...m, schedules: m.schedules.filter((x) => x.id !== op.id), updatedAt: iso() } : m)) });
    case "connector.save": {
      const c = op.connector;
      if (!c || !validId(c.id)) return fail("That connector could not be saved.");
      if (!c.name.trim()) return fail("Give the connector a name.");
      if (!allowedUrl(c.url) && !isProgram(c.url) && !(isAccount(c.url) && c.url.length > ACCOUNT_SCHEME.length)) return fail("The connector URL must start with https:// (http://localhost and http://127.0.0.1 are allowed for testing).");
      return done(tidyAccounts({ ...team, connectors: upsert(team.connectors, { ...c, name: c.name.trim(), url: c.url.trim(), updatedAt: iso() }) }));
    }
    case "connector.delete":
      return done(tidyAccounts({ ...team, connectors: team.connectors.filter((c) => c.id !== op.id), members: team.members.map((m) => (placeOf(m, "connectorIds", op.id) !== "gone" ? tidyMember({ ...m, ...put(m, "connectorIds", op.id, "gone") }) : m)) }));
    case "skill.save": {
      const s = op.skill;
      if (!s || !validId(s.id)) return fail("That skill could not be saved.");
      if (!s.name.trim()) return fail("Give the skill a name.");
      // Who learned it is the main process's to keep; the lock is the owner's.
      const { learnedBy: _learnedBy, locked, ...rest } = s;
      const learnedBy = team.skills.find((x) => x.id === s.id)?.learnedBy;
      return done({ ...team, skills: upsert(team.skills, { ...rest, name: s.name.trim(), updatedAt: iso(), ...(learnedBy ? { learnedBy } : {}), ...(locked === true ? { locked } : {}) }) });
    }
    case "skill.delete":
      return done({ ...team, skills: team.skills.filter((s) => s.id !== op.id), members: team.members.map((m) => (placeOf(m, "skillIds", op.id) !== "gone" ? tidyMember({ ...m, ...put(m, "skillIds", op.id, "gone") }) : m)) });
    case "card.save": {
      const c = op.card;
      if (!c || !validId(c.id)) return fail("That card could not be saved.");
      if (!c.title.trim()) return fail("Give the card a title.");
      if (!isStatus(c.status)) return fail("That status is not known.");
      if (c.assigneeId !== null && !team.members.some((m) => m.id === c.assigneeId)) return fail("That team member no longer exists.");
      const old = team.cards.find((x) => x.id === c.id);
      if (!old) return done(addCard(team, newCard({ id: c.id, title: c.title.trim(), detail: c.detail ?? "", status: c.status, assigneeId: c.assigneeId, createdBy: "admin", ...(c.teamId ? { teamId: c.teamId } : {}), ...(c.itemId ? { itemId: c.itemId } : {}), ...projectField(team, c.projectId) })));
      // Only what the editor edits: comments, the result and the dates stay as the main process has them.
      const { projectId: _project, ...kept } = old;
      const patch: Card = { ...kept, title: c.title.trim(), detail: c.detail ?? "", status: c.status, assigneeId: c.assigneeId, runningOn: c.status === "running" ? old.runningOn : "", updatedAt: iso(), ...projectField(team, c.projectId) };
      return done(withCards(team, team.cards.map((x) => (x.id === c.id ? patch : x))));
    }
    case "card.move": {
      if (!isStatus(op.status)) return fail("That status is not known.");
      return done(withCards(team, team.cards.map((c) => (c.id === op.id ? { ...c, status: op.status, runningOn: op.status === "running" ? c.runningOn : "", updatedAt: iso() } : c))));
    }
    case "card.comment": {
      const text = String(op.text ?? "").trim();
      return text ? done(commentCard(team, op.id, "admin", cut(text, 4000))) : fail("Write a comment first.");
    }
    case "card.delete":
      return done({ ...team, cards: team.cards.filter((c) => c.id !== op.id) });
    default:
      return fail("That change is not known.");
  }
}
