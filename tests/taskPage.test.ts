// Spec sections 33 and 34: a task's status and assignee, a project's assignee and members, and who may take its tasks.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, type Cipher } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import type { Item } from "../shared/types";
import { TASK_STATUS, taskAssignee, taskFacts, taskStatus } from "../shared/workforce/given";
import { applyOp } from "../shared/workforce/ops";
import { assigneeName, outsideProject, projectAssignee, projectMembers, projectTakesMember, projectTakesTeam } from "../shared/workforce/project";
import { emptyTeam, newCard, newMember, tidyProject } from "../shared/workforce/team";
import { EVERYONE } from "../shared/workforce/teams";
import type { CardStatus, Project, Run, Team } from "../shared/workforce/types";

const at = (hour: number) => new Date(Date.UTC(2027, 0, 4, hour)).toISOString();
const run = (status: Run["status"], hour: number, patch: Partial<Run> = {}): Run => ({ id: `r${hour}${status}`, parentRunId: null, memberId: "atlas", origin: "task", input: "", output: "", status, error: "", steps: [], startedAt: at(hour), endedAt: null, itemId: "t", ...patch });
const card = (status: CardStatus, hour: number, patch = {}) => ({ ...newCard({ status, itemId: "t", ...patch }), createdAt: at(hour) });

const agent = (id: string, name: string) => newMember("agent", { id, name });
const [muse, scout, ledger, atlas] = [agent("muse", "Muse"), agent("scout", "Scout"), agent("ledger", "Ledger"), agent("atlas", "Atlas")];
const team: Team = {
  ...emptyTeam(), members: [muse, scout, ledger, atlas], coordinatorId: "atlas",
  teams: [{ id: "marketing", name: "Marketing", memberIds: ["muse", "scout"], mode: "hub" }, { id: "finance", name: "Finance", memberIds: ["ledger"], mode: "hub" }],
};

describe("a task's status and assignee (spec section 33)", () => {
  it("has one of five statuses, decided in order", () => {
    expect(taskStatus(true, [run("failed", 9)], undefined)).toBe("done");
    expect(taskStatus(false, [run("failed", 9)], undefined)).toBe("failed");
    expect(taskStatus(false, [run("failed", 9), run("running", 10)], undefined)).toBe("working");
    expect(taskStatus(false, [run("failed", 10), run("succeeded", 9)], undefined)).toBe("failed");
    expect(taskStatus(false, [run("succeeded", 9)], undefined)).toBe("review");
    expect(taskStatus(false, [], card("todo", 9))).toBe("working");
    expect(taskStatus(false, [], card("done", 9))).toBe("review");
    expect(taskStatus(false, [run("succeeded", 10)], card("running", 9))).toBe("review");
    expect(taskStatus(false, [], undefined)).toBe("todo");
    expect(Object.values(TASK_STATUS)).toEqual(["To do", "In progress", "Failed", "To review", "Done"]);
  });

  it("names who the task was last given to", () => {
    expect(taskAssignee(team, [run("succeeded", 9, { teamId: "marketing", memberId: "muse" })], undefined)).toBe("Marketing");
    expect(taskAssignee(team, [run("succeeded", 9)], undefined)).toBe("Atlas");
    expect(taskAssignee(team, [], card("todo", 9, { teamId: "marketing" }))).toBe("Marketing");
    expect(taskAssignee(team, [], card("todo", 9, { assigneeId: "ledger" }))).toBe("Ledger");
    expect(taskAssignee(team, [], undefined)).toBe("Not assigned");
  });

  it("says the project: the task's own, else that of its newest execution", () => {
    const withProjects = { ...team, projects: [{ id: "p1", name: "Launch" }, { id: "p2", name: "Books" }] };
    expect(taskFacts({ id: "t", done: false, projectId: "p1" }, { team: withProjects, runs: [run("succeeded", 9, { projectId: "p2" })] }).project).toBe("Launch");
    expect(taskFacts({ id: "t", done: false }, { team: withProjects, runs: [run("succeeded", 9, { projectId: "p2" })] }).project).toBe("Books");
    expect(taskFacts({ id: "t", done: false }, { team: withProjects, runs: [] })).toMatchObject({ project: null, status: "todo", assignee: "Not assigned" });
  });
});

describe("a project's assignee and members (spec section 34)", () => {
  const launch: Project = { id: "p1", name: "Launch", teamId: "marketing" }, books: Project = { id: "p2", name: "Books", memberId: "atlas" }, open: Project = { id: "p3", name: "Open" };

  it("assigned to a team: its members, and its tasks go to the team or to one of them", () => {
    expect(projectMembers(team, launch).map((m) => m.name)).toEqual(["Muse", "Scout"]);
    expect(assigneeName(projectAssignee(team, launch))).toBe("Marketing");
    expect(projectTakesTeam(team, launch, "marketing") && projectTakesMember(team, launch, "muse") && projectTakesMember(team, launch, "scout")).toBe(true);
    expect(projectTakesMember(team, launch, "ledger") || projectTakesTeam(team, launch, "finance") || projectTakesTeam(team, launch, EVERYONE)).toBe(false);
  });

  it("assigned to one agent: its only member, and no team", () => {
    expect(projectMembers(team, books).map((m) => m.name)).toEqual(["Atlas"]);
    expect(projectTakesMember(team, books, "atlas")).toBe(true);
    expect(projectTakesTeam(team, books, "marketing") || projectTakesMember(team, books, "muse")).toBe(false);
  });

  it("with no assignee, or no project, anyone may take the task", () => {
    expect(projectMembers(team, open)).toHaveLength(4);
    expect(projectTakesTeam(team, open, "finance") && projectTakesTeam(team, open, EVERYONE) && projectTakesMember(team, open, "ledger") && projectTakesMember(team, null, "muse")).toBe(true);
  });

  it("is read with the team only when saved with both, and a deleted team reads as no assignee", () => {
    expect(tidyProject({ ...launch, memberId: "atlas" })).toEqual({ id: "p1", name: "Launch", teamId: "marketing" });
    expect(tidyProject(open)).toEqual({ id: "p3", name: "Open" });
    const gone: Project = { id: "p4", name: "Gone", teamId: "no-such-team" };
    expect(projectAssignee(team, gone).kind).toBe("none");
    expect(projectMembers(team, gone)).toHaveLength(4);
    expect(outsideProject(launch)).toBe("This task belongs to the project Launch. Give it to one of the project's members.");
  });

  it("is assigned by a person: one team, or one member, or no one", () => {
    const start = { ...team, members: [newMember("human", { id: "ceo", name: "Sam" }), ...team.members.map((m) => ({ ...m, managerId: "ceo" }))], projects: [open] };
    const toTeam = applyOp(start, { type: "project.assign", id: "p3", teamId: "marketing" });
    expect(toTeam.ok && toTeam.team.projects![0]).toEqual({ id: "p3", name: "Open", teamId: "marketing" });
    const toMember = applyOp(toTeam.ok ? toTeam.team : start, { type: "project.assign", id: "p3", memberId: "atlas" });
    expect(toMember.ok && toMember.team.projects![0]).toEqual({ id: "p3", name: "Open", memberId: "atlas" });
    const toNone = applyOp(toMember.ok ? toMember.team : start, { type: "project.assign", id: "p3" });
    expect(toNone.ok && toNone.team.projects![0]).toEqual({ id: "p3", name: "Open" });
    expect(applyOp(start, { type: "project.assign", id: "p3", teamId: "nowhere" })).toEqual({ ok: false, error: "That team no longer exists." });
    expect(applyOp(start, { type: "project.assign", id: "p3", teamId: EVERYONE, memberId: "nobody" })).toEqual({ ok: false, error: "That member is no longer on the team." });
    expect(applyOp(start, { type: "project.assign", id: "nope", teamId: "marketing" })).toEqual({ ok: false, error: "That project no longer exists." });
    // Renaming it keeps the assignee.
    const renamed = applyOp(toTeam.ok ? toTeam.team : start, { type: "project.save", project: { id: "p3", name: "Opening" } });
    expect(renamed.ok && renamed.team.projects![0]).toEqual({ id: "p3", name: "Opening", teamId: "marketing" });
  });
});

describe("giving a task of a project (spec section 34)", () => {
  const cleanUp: (() => void)[] = [];
  afterEach(() => { for (const f of cleanUp.splice(0)) f(); });
  const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (d) => d.toString() };
  const item = (id: string, projectId?: string): Item => ({ id, title: `Task ${id}`, notes: "", kind: "task", date: null, done: false, pinned: false, priority: "none", listId: null, createdAt: 0, doneAt: null, ...(projectId ? { projectId } : {}) });

  it("refuses anyone outside the project, with the project's name", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
    const store = new WorkforceStore(dir, cipher);
    store.load();
    let planner = { ...emptyData(), items: [item("a", "p1"), item("b", "p2"), item("c")] };
    const host = new WorkforceHost({ store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch, openBrowser: async () => {}, appVersion: "0", deviceName: "test", send: () => {}, warning: null });
    cleanUp.push(() => void host.stop(), () => fs.rmSync(dir, { recursive: true, force: true }));
    const sam = newMember("human", { id: "sam", name: "Sam" });
    store.setTeam({ ...team, members: [...team.members, sam], projects: [{ id: "p1", name: "Launch", teamId: "marketing" }, { id: "p2", name: "Books", memberId: "sam" }] });
    const refusal = { ok: false, error: "This task belongs to the project Launch. Give it to one of the project's members." };
    expect(host.giveTask({ itemId: "a", to: "ledger" })).toEqual(refusal);
    expect(host.giveTask({ itemId: "a", teamId: "finance" })).toEqual(refusal);
    expect(host.giveTask({ itemId: "a", teamId: EVERYONE })).toEqual(refusal);
    expect(host.giveTask({ itemId: "a" })).toEqual(refusal);
    expect(host.giveTask({ text: "Something new", projectId: "p1", to: "atlas" })).toEqual(refusal);
    expect(store.runs).toHaveLength(0);
    // Its team and its members take it.
    expect(host.giveTask({ itemId: "a", teamId: "marketing" }).ok).toBe(true);
    expect(host.giveTask({ itemId: "a", to: "scout" }).ok).toBe(true);
    expect(store.runs.filter((r) => !r.parentRunId).map((r) => r.memberId).sort()).toEqual(["muse", "scout"]);
    // A project of one person: the task is theirs on the board, and no execution starts.
    const before = store.runs.length;
    expect(host.giveTask({ itemId: "b", to: "sam" })).toEqual({ ok: true, value: null });
    expect(store.runs).toHaveLength(before);
    expect(store.team.cards.find((c) => c.itemId === "b")).toMatchObject({ assigneeId: "sam", projectId: "p2" });
    expect(taskFacts(planner.items[1], { team: store.team, runs: store.runs })).toMatchObject({ assignee: "Sam", status: "working", project: "Books" });
    expect(host.giveTask({ itemId: "b", to: "atlas" })).toEqual({ ok: false, error: "This task belongs to the project Books. Give it to one of the project's members." });
    // A task with no project goes anywhere, as before.
    expect(host.giveTask({ itemId: "c", teamId: "finance" }).ok).toBe(true);
  });
});
