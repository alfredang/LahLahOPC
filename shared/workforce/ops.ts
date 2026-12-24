// Every change the admin can make to the team from the window, as one checked operation.
// The window sends an operation; the main process applies it to the team it holds, so a change made
// by an agent a moment earlier (a new card, a schedule's last run) is never overwritten.
import {
  addCard, allowedUrl, commentCard, deleteMember, isStatus, memberProblem, newCard, setManager, starterTeam, withCards, type Edit,
} from "./team";
import { MODES, cut, iso, type Card, type CardStatus, type Connector, type Member, type Skill, type Team } from "./types";

export type TeamOp =
  | { type: "settings"; patch: Partial<Pick<Team, "company" | "mode" | "coordinatorId" | "reviewBeforeDone">> }
  | { type: "starter" }
  | { type: "member.save"; member: Member }
  | { type: "member.delete"; id: string }
  | { type: "member.manager"; id: string; managerId: string | null }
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

export function applyOp(team: Team, op: TeamOp): Edit {
  switch (op.type) {
    case "settings": {
      const next = { ...team };
      const p = op.patch ?? {};
      if (p.company) next.company = { ...team.company, name: cut(String(p.company.name ?? ""), 200), mission: cut(String(p.company.mission ?? ""), 2000) };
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
    case "starter":
      return team.members.length ? fail("The starter team is only offered when there are no members.") : done(starterTeam(team));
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
      const saved: Member = { ...m, name: m.name.trim(), schedules, managerId: old ? old.managerId : null, updatedAt: iso() };
      const next = { ...team, members: upsert(team.members, saved) };
      // The manager goes through the same check as a drag on the org chart.
      return m.managerId === saved.managerId ? done(next) : setManager(next, m.id, m.managerId);
    }
    case "member.delete":
      return done(deleteMember(team, op.id));
    case "member.manager":
      return setManager(team, op.id, op.managerId);
    case "connector.save": {
      const c = op.connector;
      if (!c || !validId(c.id)) return fail("That connector could not be saved.");
      if (!c.name.trim()) return fail("Give the connector a name.");
      if (!allowedUrl(c.url)) return fail("The connector URL must start with https:// (http://localhost and http://127.0.0.1 are allowed for testing).");
      return done({ ...team, connectors: upsert(team.connectors, { ...c, name: c.name.trim(), url: c.url.trim(), updatedAt: iso() }) });
    }
    case "connector.delete":
      return done({ ...team, connectors: team.connectors.filter((c) => c.id !== op.id), members: team.members.map((m) => (m.connectorIds.includes(op.id) ? { ...m, connectorIds: m.connectorIds.filter((x) => x !== op.id) } : m)) });
    case "skill.save": {
      const s = op.skill;
      if (!s || !validId(s.id)) return fail("That skill could not be saved.");
      if (!s.name.trim()) return fail("Give the skill a name.");
      return done({ ...team, skills: upsert(team.skills, { ...s, name: s.name.trim(), updatedAt: iso() }) });
    }
    case "skill.delete":
      return done({ ...team, skills: team.skills.filter((s) => s.id !== op.id), members: team.members.map((m) => (m.skillIds.includes(op.id) ? { ...m, skillIds: m.skillIds.filter((x) => x !== op.id) } : m)) });
    case "card.save": {
      const c = op.card;
      if (!c || !validId(c.id)) return fail("That card could not be saved.");
      if (!c.title.trim()) return fail("Give the card a title.");
      if (!isStatus(c.status)) return fail("That status is not known.");
      if (c.assigneeId !== null && !team.members.some((m) => m.id === c.assigneeId)) return fail("That team member no longer exists.");
      const old = team.cards.find((x) => x.id === c.id);
      if (!old) return done(addCard(team, newCard({ id: c.id, title: c.title.trim(), detail: c.detail ?? "", status: c.status, assigneeId: c.assigneeId, createdBy: "admin" })));
      // Only what the editor edits: comments, the result and the dates stay as the main process has them.
      const patch: Card = { ...old, title: c.title.trim(), detail: c.detail ?? "", status: c.status, assigneeId: c.assigneeId, runningOn: c.status === "running" ? old.runningOn : "", updatedAt: iso() };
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
