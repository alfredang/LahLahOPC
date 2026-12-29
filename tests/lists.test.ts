// Spec section 36, "No Lists": an older planner's lists become projects, once.
import { describe, expect, it } from "vitest";
import { emptyData, readData, searchItems } from "../shared/planner";
import type { Item, PlannerData } from "../shared/types";
import { listsToProjects } from "../shared/workforce/lists";
import { plannerAdd, plannerList } from "../shared/workforce/plannerTools";
import { emptyTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Team } from "../shared/workforce/types";

const item = (id: string, patch: Partial<Item> = {}): Item => ({ id, title: id, notes: "", kind: "task", date: null, done: false, pinned: false, priority: "none", listId: null, createdAt: 0, doneAt: null, ...patch });

describe("spec section 36: no lists", () => {
  it("test vector: lists Shop and shop become one project; a task without a project gets it, one with a project keeps it, an appointment just leaves", () => {
    const team: Team = { ...emptyTeam(), projects: [{ id: "launch", name: "Launch" }] };
    const data: PlannerData = {
      ...emptyData(), lists: [{ id: "l1", name: "Shop" }, { id: "l2", name: "shop" }],
      items: [item("plain", { listId: "l1" }), item("kept", { listId: "l1", projectId: "launch" }), item("visit", { listId: "l1", kind: "appointment", date: 1 }), item("small", { listId: "l2" }), item("loose")],
    };
    const moved = listsToProjects(data, team);
    expect(moved.changed).toBe(true);
    expect(moved.team.projects!.map((p) => p.name)).toEqual(["Launch", "Shop"]);
    const shop = moved.team.projects![1].id;
    expect(moved.data.lists).toEqual([]);
    expect(moved.data.items.map((i) => [i.id, i.listId, i.projectId])).toEqual([["plain", null, shop], ["kept", null, "launch"], ["visit", null, undefined], ["small", null, shop], ["loose", null, undefined]]);
    // The team file takes the new project, and opening the app again changes nothing.
    expect(readTeam(JSON.parse(serializeTeam(moved.team))).projects).toEqual(moved.team.projects);
    const again = listsToProjects(moved.data, moved.team);
    expect([again.changed, again.data, again.team]).toEqual([false, moved.data, moved.team]);
    expect(again.data).toBe(moved.data);
    expect(again.team).toBe(moved.team);
  });

  it("uses a project that is there whatever its case, and makes no project for a list with no name", () => {
    const team: Team = { ...emptyTeam(), projects: [{ id: "p", name: "SHOP" }] };
    const data: PlannerData = { ...emptyData(), lists: [{ id: "l1", name: " shop " }, { id: "l2", name: "  " }], items: [item("a", { listId: "l1" }), item("b", { listId: "l2" }), item("gone", { listId: "l1", projectId: "deleted" })] };
    const moved = listsToProjects(data, team);
    expect(moved.team).toBe(team);
    expect(moved.data.items.map((i) => [i.listId, i.projectId])).toEqual([[null, "p"], [null, undefined], [null, "p"]]);
    expect(moved.data.lists).toEqual([]);
  });

  it("still reads an old file with lists, and a new file without the key", () => {
    const old = readData(JSON.stringify({ version: 1, lists: [{ id: "l", name: "Shop" }], items: [{ id: "1", title: "x", listId: "l" }] }));
    expect([old.lists, old.items[0].listId]).toEqual([[{ id: "l", name: "Shop" }], "l"]);
    expect(readData(JSON.stringify({ version: 1, items: [{ id: "1", title: "x", sample: "kopi-kakis" }] }))).toMatchObject({ lists: [], items: [{ id: "1", listId: null, sample: "kopi-kakis" }] });
  });

  it("searches the project's name where it searched the list's", () => {
    const all = [item("a", { title: "Call Ben", projectId: "p" }), item("b", { notes: "ask ben" }), item("c")];
    const name = (i: Item) => (i.projectId === "p" ? "Clients" : null);
    expect(searchItems(all, name, "BEN").map((i) => i.id)).toEqual(["a", "b"]);
    expect(searchItems(all, name, "clients ben").map((i) => i.id)).toEqual(["a"]);
  });

  it("the planner tools name a project of the team, and never make a list", () => {
    const team: Team = { ...emptyTeam(), projects: [{ id: "p1", name: "Launch" }] };
    const first = plannerAdd(emptyData(), { title: "Book venue", kind: "task", project: " launch " }, 0, team);
    expect(first).toMatchObject({ ok: true, message: 'Added the to-do "Book venue". Project: Launch.' });
    expect(first.ok && [first.team, first.data.lists, first.data.items[0].projectId, first.data.items[0].listId]).toEqual([undefined, [], "p1", null]);
    const made = plannerAdd(emptyData(), { title: "Draw pages", kind: "task", project: "Website" }, 0, team);
    expect(made).toMatchObject({ ok: true, message: 'Added the to-do "Draw pages". New project: Website.' });
    expect(made.ok && made.team!.projects!.map((p) => p.name)).toEqual(["Launch", "Website"]);
    expect(made.ok && made.data.items[0].projectId).toBe(made.ok && made.team!.projects![1].id);
    // An appointment has no project.
    const meet = plannerAdd(emptyData(), { title: "Kick-off", kind: "appointment", date: "2026-12-28 10:00", project: "Website" }, 0, team);
    expect(meet).toMatchObject({ ok: true, message: 'Added the appointment "Kick-off" for 2026-12-28 10:00.' });
    expect(meet.ok && [meet.team, meet.data.items[0].projectId]).toEqual([undefined, undefined]);
    expect(first.ok && JSON.parse(plannerList(first.data, 7, 0, team.projects))).toEqual({ todos: [{ title: "Book venue", project: "Launch" }], appointments: [], days: 7 });
  });
});
