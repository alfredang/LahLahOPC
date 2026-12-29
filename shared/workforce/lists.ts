// No Lists (spec section 36): work is grouped by project, and by nothing else. An app that kept planner lists turns
// them into projects once, when it opens with lists still there.
import type { PlannerData } from "../types";
import { cleanName, newProject, withLevels } from "./team";
import type { Project, Team } from "./types";

/**
 * Each list becomes the project with the same name (case ignored), made when there is none. A task of the list that has
 * no project gets that project; one that already has a project keeps it. An appointment just leaves the list. A list with
 * no name becomes no project. Then no list is left. With no list and no item in a list, both are returned as they are.
 */
export function listsToProjects(data: PlannerData, team: Team): { data: PlannerData; team: Team; changed: boolean } {
  if (!data.lists.length && !data.items.some((i) => i.listId !== null)) return { data, team, changed: false };
  let projects: Project[] = team.projects ?? [];
  const made = projects.length;
  const projectOf = new Map<string, string>();
  for (const list of data.lists) {
    const name = cleanName(list.name);
    if (!name) continue;
    let project = projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!project) {
      project = newProject(name);
      projects = [...projects, project];
    }
    projectOf.set(list.id, project.id);
  }
  const known = new Set(projects.map((p) => p.id));
  const items = data.items.map((i) => {
    if (i.listId === null) return i;
    const project = projectOf.get(i.listId);
    // A project that is gone counts as none.
    const takes = i.kind === "task" && project && !(i.projectId && known.has(i.projectId));
    return { ...i, listId: null, ...(takes ? { projectId: project } : {}) };
  });
  return { data: { ...data, lists: [], items }, team: projects.length === made ? team : withLevels(team, projects, team.teamMemory ?? {}), changed: true };
}
