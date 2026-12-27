// The log files: every finished task, whatever its end, once, and never a key.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceStore, type Cipher } from "../electron/workforceStore";
import { withoutKeys } from "../shared/workforce/log";
import { emptyTeam, newMember } from "../shared/workforce/team";
import { iso, type Run } from "../shared/workforce/types";

const cleanUp: (() => void)[] = [];
afterEach(() => { for (const f of cleanUp.splice(0)) f(); });
const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t), decrypt: (d) => d.toString() };
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
  cleanUp.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const open = (dir: string) => {
  const store = new WorkforceStore(dir, cipher);
  store.load();
  return store;
};
const T = new Date(2026, 11, 28, 9, 5, 0).getTime();
const run = (id: string, patch: Partial<Run> = {}): Run => ({ id, parentRunId: null, memberId: "m", origin: "task", input: `do ${id}`, output: `${id} done`, status: "succeeded", error: "", steps: [], startedAt: iso(T), endedAt: iso(T + 5000), ...patch });
const file = (dir: string, day = "2026-12-28") => fs.readFileSync(path.join(dir, "execution-log", `${day}.txt`), "utf8");

describe("the log files", () => {
  it("get a finished task once, with its parts, oldest line first, readable by this user only", () => {
    const dir = folder(), store = open(dir);
    store.setTeam({ ...emptyTeam(), members: [newMember("agent", { id: "m", name: "Atlas" }), newMember("agent", { id: "n", name: "Nova" })] });
    const top = run("top", { status: "running", output: "", endedAt: null });
    store.addRun(top);
    store.log([top]);
    expect(fs.existsSync(path.join(dir, "execution-log"))).toBe(false);
    store.addRun(run("part", { parentRunId: "top", memberId: "n", endedAt: iso(T + 3000) }));
    Object.assign(top, { status: "failed", error: "No answer.", endedAt: iso(T + 5000), steps: [{ at: iso(T + 3000), kind: "handoff", title: "Delegated to Nova", detail: "two\nlines" }] });
    store.log([top]);
    store.log([top]);
    expect(file(dir)).toBe([
      "2026-12-28 09:05:00  Atlas  Started  Assigned to Everyone · do top", "2026-12-28 09:05:00  Nova  Started  do part", "2026-12-28 09:05:03  Nova  Finished  Started 09:05 · Ended 09:05 · 3 s · part done",
      "2026-12-28 09:05:03  Atlas  Hand-off  Delegated to Nova · two lines", "2026-12-28 09:05:05  Atlas  Failed  Started 09:05 · Ended 09:05 · 5 s · No answer.", "", "",
    ].join("\n"));
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "execution-log", "2026-12-28.txt")).mode & 0o777).toBe(0o600);
    // Not again after a restart, and still there when the history is cleared.
    const again = open(dir);
    again.clearRuns();
    expect(file(dir).match(/do top/g)).toHaveLength(1);
  });

  it("get the tasks of an older version, and one cut off by closing the app, at the next start", () => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, "runs.json"), JSON.stringify([run("cut", { status: "running", output: "", endedAt: null, startedAt: iso(T + 86_400_000) }), run("old")]));
    const store = open(dir);
    expect(file(dir)).toContain("do old");
    expect(file(dir, "2026-12-29")).toMatch(/Failed {2}Started 09:05 · Ended 09:05 · 0 s · The app was closed before this run finished\./);
    expect(store.runs.every((r) => r.logged)).toBe(true);
    open(dir);
    expect(file(dir).match(/do old/g)).toHaveLength(1);
  });

  it("get a task that leaves the history before it was written down", () => {
    const dir = folder(), store = open(dir);
    store.addRun(run("quick"));
    store.clearRuns();
    expect(file(dir)).toContain("quick done");
  });

  it("never hold a key or token", () => {
    const dir = folder(), store = open(dir);
    const grant = { url: "https://x.example/mcp", resource: "r", tokenEndpoint: "https://x.example/token", clientId: "public-client", accessToken: "acc-111-secret", refreshToken: "ref-222-secret", clientSecret: "cli-333-secret", expiresAt: null };
    store.setSecret("provider:openai", "plain-provider-key-42");
    store.setSecret("client:google", JSON.stringify({ clientId: "google-client", clientSecret: "goo/444+secret" }));
    store.setSecret("signin:c", JSON.stringify(grant));
    store.setSecret("env:c", "MODE=fast\nROOM_KEY=room-555-secret");
    const input = `a plain-provider-key-42 b acc-111-secret ref-222-secret cli-333-secret room-555-secret goo/444+secret ${encodeURIComponent("goo/444+secret")} fast public-client`;
    store.addRun(run("keys", { input, steps: [{ at: iso(T), kind: "tool", title: "Look", detail: "cut off plain-provider-ke" }], output: "Authorization: Bearer abcdefgh12345678 sk-proj-ABCDEFGH1234 ghp_ABCDEFGHIJKL12" }));
    store.log(store.runs);
    const text = file(dir);
    expect(text).not.toMatch(/secret|provider-k|abcdefgh1234|ABCDEFGH/);
    expect(text).toContain("fast public-client");
  });

  it("leave ordinary words alone", () => {
    const line = "2026-12-28 09:05:00  Atlas  Finished  3 s · The bearer of this ticket, task-list, and https://example.com/a";
    expect(withoutKeys(line, ["abcd1234"])).toBe(line);
  });
});
