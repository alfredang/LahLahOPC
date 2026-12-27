import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, type Cipher } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import type { Item } from "../shared/types";
import { givenState } from "../shared/workforce/given";
import { executionLog, logSize } from "../shared/workforce/log";
import { emptyTeam, newCard, newMember } from "../shared/workforce/team";
import type { CardStatus, Run } from "../shared/workforce/types";

const cleanUp: (() => void)[] = [];
afterEach(() => { for (const f of cleanUp.splice(0)) f(); });
const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (d) => d.toString() };
const item: Item = { id: "item-1", title: "Find a venue", notes: "Near the MRT.", kind: "task", date: null, done: false, pinned: false, priority: "none", listId: null, createdAt: 0, doneAt: null };
const atlas = newMember("agent", { name: "Atlas" }), nova = newMember("agent", { name: "Nova", managerId: atlas.id });

function open(mode: "hub" | "kanban" | "a2a", members = [atlas, nova]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
  const store = new WorkforceStore(dir, cipher);
  store.load();
  let planner = { ...emptyData(), items: [item] };
  const host = new WorkforceHost({ store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch, openBrowser: async () => {}, appVersion: "0", deviceName: "test", send: () => {}, warning: null });
  cleanUp.push(() => void host.stop(), () => fs.rmSync(dir, { recursive: true, force: true }));
  store.setTeam({ ...emptyTeam(), mode, members, coordinatorId: members.length ? atlas.id : null });
  return { dir, store, host };
}
const file = (dir: string) => fs.readFileSync(path.join(dir, "workforce.json"), "utf8");

describe("giving a to-do to the team", () => {
  it("starts a task for the coordinator with the title and notes; the link stays on the run", async () => {
    const { dir, store, host } = open("hub");
    expect(host.giveTask({ itemId: "item-1" })).toEqual({ ok: true, value: expect.any(String) });
    expect(store.runs[0]).toMatchObject({ memberId: atlas.id, origin: "task", input: "Find a venue\n\nNear the MRT.", itemId: "item-1" });
    expect(file(dir)).not.toContain("item-1");
    // Nothing was agreed to, so it fails before the first model call, and that is in the log too.
    await new Promise((r) => setTimeout(r, 20));
    expect(executionLog(store.runs).map((l) => l.event)).toEqual(["Failed", "Started"]);
    expect(logSize(store.runs)).toBe(2);
  });

  it("makes a card in Kanban; the link is kept on this device and goes with the card", () => {
    const { dir, store, host } = open("kanban");
    expect(host.giveTask({ itemId: "item-1" }).ok).toBe(true);
    const [card] = store.team.cards;
    expect(card).toMatchObject({ title: "Find a venue", detail: "Near the MRT.", status: "triage", createdBy: "admin" });
    expect(store.device.givenCards).toEqual({ [card.id]: "item-1" });
    expect(file(dir)).not.toContain("item-1");
    expect(host.edit({ type: "card.delete", id: card.id }).ok).toBe(true);
    expect(store.device.givenCards).toEqual({});
  });

  it("goes to a team, in a structure for this task alone", () => {
    const { store, host } = open("hub");
    const crew = { id: "t1", name: "Research", memberIds: [nova.id], mode: "hub" as const };
    expect(host.edit({ type: "teams.save", team: crew }).ok).toBe(true);
    expect(host.giveTask({ itemId: "item-1", teamId: "t1" })).toEqual({ ok: true, value: store.runs[0].id });
    expect(store.runs[0]).toMatchObject({ memberId: nova.id, teamId: "t1", itemId: "item-1" });
    expect(host.giveTask({ text: "Call them", teamId: "t1", mode: "kanban" })).toEqual({ ok: true, value: null });
    expect(store.team.cards[0]).toMatchObject({ title: "Call them", teamId: "t1", status: "triage" });
    expect(store.device.boardCards).toEqual([]);
    // For everyone the card needs a mark on this device, because the company itself is not in Kanban.
    expect(host.giveTask({ text: "Plan\nthe fair", mode: "kanban", memberId: atlas.id }).ok).toBe(true);
    expect(store.team.cards[1]).toMatchObject({ title: "Plan", detail: "Plan\nthe fair", status: "todo", assigneeId: atlas.id });
    expect(store.device.boardCards).toEqual([store.team.cards[1].id]);
    expect(store.team.mode).toBe("hub");
    host.edit({ type: "card.delete", id: store.team.cards[1].id });
    expect(store.device.boardCards).toEqual([]);
    expect(host.giveTask({ text: "Hi", teamId: "gone" })).toMatchObject({ ok: false, error: "That team no longer exists." });
  });

  it("says why when there is no agent, or the to-do is gone", () => {
    expect(open("hub", []).host.giveTask({ itemId: "item-1" })).toMatchObject({ ok: false, error: expect.stringContaining("Add an agent") });
    expect(open("hub").host.giveTask({ itemId: "nope" })).toMatchObject({ ok: false, error: expect.stringContaining("no longer open") });
  });

  it("clearing the history keeps everything under a task that still runs", () => {
    const { store, host } = open("hub");
    const run = (id: string, parentRunId: string | null, status: Run["status"]): Run => ({ id, parentRunId, memberId: "m", origin: "task", input: "", output: "", status, error: "", steps: [], startedAt: "2026-12-28T00:00:00Z", endedAt: null });
    for (const r of [run("old", null, "succeeded"), run("top", null, "running"), run("child", "top", "succeeded")]) store.addRun(r);
    host.clearRuns();
    expect(store.runs.map((r) => r.id)).toEqual(["child", "top"]);
  });
});

describe("what a given to-do's row says", () => {
  const run = (patch: Partial<Run>): Run => ({ id: "r", parentRunId: null, memberId: atlas.id, origin: "task", input: "", output: "", status: "succeeded", error: "", steps: [], startedAt: "2026-12-28T01:00:00Z", endedAt: null, itemId: "i", ...patch });
  const state = (runs: Run[], status?: CardStatus, assigneeId: string | null = nova.id) => {
    const cards = status ? [newCard({ id: "c", status, assigneeId, createdAt: "2026-12-28T00:00:00Z" })] : [];
    return givenState("i", { team: { ...emptyTeam(), members: [atlas, nova], cards }, runs, givenCards: { c: "i" } });
  };
  it("follows its latest task", () => {
    expect(state([])).toBeNull();
    expect(state([run({ itemId: "other" })])).toBeNull();
    expect(state([run({ status: "running" })])).toEqual({ kind: "working", text: "Atlas is working", runId: "r" });
    expect(state([run({}), run({ id: "older", status: "failed" })])).toEqual({ kind: "done", text: "Done by Atlas", runId: "r" });
    expect(state([run({ status: "failed" })])).toMatchObject({ kind: "failed", text: "Failed" });
    expect(state([run({ memberId: "gone" })])!.text).toBe("Done by a removed member");
  });
  it("follows its card on the board, where triage alone is not done", () => {
    const triaged = run({ origin: "card" });
    expect(state([], "triage", null)).toEqual({ kind: "waiting", text: "On the board", runId: null });
    expect(state([triaged], "todo")).toMatchObject({ kind: "waiting", text: "On the board", runId: "r" });
    expect(state([triaged], "running")!.text).toBe("Nova is working");
    expect(state([triaged], "review")!.text).toBe("Done by Nova");
    expect(state([triaged], "blocked")!.text).toBe("Failed");
    // Given again without the board.
    expect(state([run({ status: "failed" })], "done")!.text).toBe("Failed");
  });
});
