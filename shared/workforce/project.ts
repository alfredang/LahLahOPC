// A project's assignee and members (spec section 34). People: CEO, humans, agents, teams. Work: company, projects,
// tasks, executions. The two meet here: a project is assigned to one team, or one agent or person, and its tasks go
// to its members only.
import { EVERYONE, allCrews, type Crew } from "./teams";
import type { Member, Project, Team } from "./types";

export type ProjectAssignee = { kind: "none" } | { kind: "team"; crew: Crew } | { kind: "member"; member: Member };

/** Who the project is assigned to. A team or a member that is gone reads as no one. */
export function projectAssignee(team: Team, project: Project | null | undefined): ProjectAssignee {
  if (!project) return { kind: "none" };
  if (project.teamId) {
    const crew = allCrews(team).find((c) => c.id === project.teamId && c.id !== EVERYONE);
    return crew ? { kind: "team", crew } : { kind: "none" };
  }
  const member = project.memberId ? team.members.find((m) => m.id === project.memberId) : undefined;
  return member ? { kind: "member", member } : { kind: "none" };
}
export const assigneeName = (a: ProjectAssignee) => (a.kind === "team" ? a.crew.name : a.kind === "member" ? a.member.name : "Not assigned");
/** What the menus hold: `team:<id>`, `member:<id>` or nothing. */
export const assigneeValue = (a: ProjectAssignee) => (a.kind === "team" ? `team:${a.crew.id}` : a.kind === "member" ? `member:${a.member.id}` : "");

/** The members of its team, or the one agent or person, or with no assignee everyone in the company. */
export function projectMembers(team: Team, project: Project | null | undefined): Member[] {
  const a = projectAssignee(team, project);
  return a.kind === "team" ? a.crew.members : a.kind === "member" ? [a.member] : team.members;
}
/** Whether a task of this project may go to this team as a whole. */
export function projectTakesTeam(team: Team, project: Project | null | undefined, teamId: string): boolean {
  const a = projectAssignee(team, project);
  return a.kind === "none" || (a.kind === "team" && a.crew.id === teamId);
}
/** Whether a task of this project may go to this member. */
export const projectTakesMember = (team: Team, project: Project | null | undefined, memberId: string) => projectMembers(team, project).some((m) => m.id === memberId);
/** What an app says when a task is given to someone outside its project. */
export const outsideProject = (project: Project) => `This task belongs to the project ${project.name}. Give it to one of the project's members.`;
