// Running an agent on a subscription (spec section 15), against stand-ins for Claude Code and Codex: the address
// the team's tools are offered at, what reaches the program and how, Stop, the time limit, and the two failures
// that have their own sentence. The stand-ins are started the way the real programs are: on Windows through a
// `.cmd` file in a folder with a space in its name. No real program is started and no model is reached.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubscriptionRunner, openTeamEndpoint, thisComputer } from "../electron/subscriptionRunner";
import type { SubscriptionJob } from "../shared/workforce/engine";
import { TOKEN_ENV } from "../shared/workforce/subscriptions";
import { installFakeCli } from "./fakeCliSetup.mjs";

let folder = "", fake: ReturnType<typeof installFakeCli>, runner: SubscriptionRunner;
const tmp = () => path.join(folder, "runs");
const make = (patch: { programs?: Record<string, string | null>; limitMs?: number } = {}) => new SubscriptionRunner({ computer: () => thisComputer(os.homedir()), tmp, appVersion: "4.0.0-test", programs: fake.programs, ...patch });
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah sub test-"));
  fake = installFakeCli(folder);
  runner = make();
});
afterEach(async () => {
  runner.close();
  // Windows lets go of a stopped program's folder a moment later. The asynchronous rm is the one that retries there.
  await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

const SYSTEM = "You are Atlas, Coordinator at Acme.\nSECRET-MEMORY-LINE", TASK = "Tell me about embers.\nIn one line.";
const tools = [{ name: "board_list", description: "List the cards.", schema: { type: "object", properties: {}, required: [] } }];
const job = (kind: SubscriptionJob["kind"], patch: Partial<SubscriptionJob> = {}): SubscriptionJob & { calls: { name: string; input: unknown }[] } => {
  const calls: { name: string; input: unknown }[] = [];
  return { kind, name: "Atlas", system: SYSTEM, input: TASK, model: "", effort: "", tools, calls, call: async (name, input) => (calls.push({ name, input }), { text: `2 cards (${name})`, isError: false }), ...patch };
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (test: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return test();
};

describe("spec section 15: the address the team's tools are offered at", () => {
  it("is on 127.0.0.1, needs the run's token, refuses a web page, and is closed when the run ends", async () => {
    const seen: string[] = [];
    const endpoint = await openTeamEndpoint(tools, async (name) => (seen.push(name), { text: "ok", isError: false }), "4.0.0-test");
    expect(endpoint.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(endpoint.token).toMatch(/^[0-9a-f]{64}$/);
    const post = (body: unknown, headers: Record<string, string> = { Authorization: `Bearer ${endpoint.token}` }, url = endpoint.url) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "board_list", arguments: {} } };

    expect((await post(call, {})).status).toBe(401);
    expect((await post(call, { Authorization: "Bearer wrong" })).status).toBe(401);
    expect((await post(call, { Authorization: `Bearer ${endpoint.token}`, Origin: "https://example.test" })).status).toBe(403);
    expect((await post(call, undefined, endpoint.url.replace("/mcp", "/other"))).status).toBe(404);
    expect((await fetch(endpoint.url, { headers: { Authorization: `Bearer ${endpoint.token}` } })).status).toBe(405);
    expect(seen).toEqual([]);

    const init = await (await post({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-03-26" } })).json();
    expect(init.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "lahlah-opc-team" } });
    expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result.tools).toEqual([{ name: "board_list", description: "List the cards.", inputSchema: tools[0].schema }]);
    expect((await (await post(call)).json()).result).toEqual({ content: [{ type: "text", text: "ok" }], isError: false });
    expect((await (await post({ jsonrpc: "2.0", id: 3, method: "resources/list" })).json()).error.code).toBe(-32601);
    expect(seen).toEqual(["board_list"]);

    await endpoint.close();
    await expect(post(call)).rejects.toThrow();
  });
});

describe("spec section 15: a run through the program", () => {
  it("Claude Code: the answer comes back, a tool call reaches the app, and nothing long or secret was on the command line", async () => {
    fake.script({ claude: { calls: [{ name: "board_list", input: { status: "todo" } }], answer: "Read “{task}”. Tools: {tools}. Board: {results}" } });
    const j = job("claude-code", { model: "claude-haiku-5-5", effort: "low" });
    const answer = await runner.run(j);
    expect(answer).toBe("Read “Tell me about embers.”. Tools: 1. Board: 2 cards (board_list)");
    expect(j.calls).toEqual([{ name: "board_list", input: { status: "todo" } }]);

    const [seen] = fake.seen();
    expect(seen).toMatchObject({ kind: "claude", system: SYSTEM, stdin: TASK, tools: ["board_list"], hasToken: true, tokenInArgs: false, cwdEmpty: true, apiKeyInEnv: false, waitsForTools: true });
    const line = seen.args.join(" ");
    expect(line).not.toContain("SECRET-MEMORY-LINE");
    expect(line).not.toContain("embers");
    expect(seen.args.slice(-4)).toEqual(["--model", "claude-haiku-5-5", "--effort", "low"]);
    expect(seen.args[seen.args.indexOf("--tools") + 1]).toBe("");
    // The files of the run are gone, and so is the address.
    expect(fs.readdirSync(tmp())).toEqual([]);
    await expect(fetch(seen.url, { method: "POST" })).rejects.toThrow();
    expect(runner.status["claude-code"]).toEqual({ state: "ready", plan: "Max" });
  });

  it("a scan for the Company Ontology (spec section 74): Claude Code is held to the team's tools, and Codex is never started", async () => {
    fake.script({ claude: { calls: [{ name: "board_list" }], answer: "NO PROPOSALS" } });
    // Full access is on for the device, and the owner's account has connectors: a scan gets neither.
    const j = job("claude-code", { scan: true, fullAccess: true, account: { items: [], others: ["gmail"], approve: async () => null } as never });
    expect(await runner.run(j)).toBe("NO PROPOSALS");
    const [seen] = fake.seen();
    const at = seen.args.indexOf("--permission-mode");
    expect(seen.args.slice(at, at + 6)).toEqual(["--permission-mode", "default", "--tools", "", "--allowedTools", "mcp__team"]);
    expect(seen.args).toContain("--strict-mcp-config");
    expect(seen.args[seen.args.indexOf("--setting-sources") + 1]).toBe("");
    for (const never of ["bypassPermissions", "--permission-prompt-tool", "--settings", "ToolSearch,Read"]) expect(seen.args).not.toContain(never);
    expect(seen).toMatchObject({ kind: "claude", tools: ["board_list"], cwdEmpty: true });

    await expect(runner.run(job("codex", { scan: true }))).rejects.toThrow("Atlas runs on Codex, which cannot be held to reading only. Pick an agent that runs on Claude Code or on an API key.");
    expect(fake.seen()).toHaveLength(1);
  });

  it("Codex: the prompt is its standard input and the token is in the environment", async () => {
    fake.script({ codex: { calls: [{ name: "board_list" }], answer: "Codex read “{task}”. {results}" } });
    const j = job("codex", { model: "gpt-5.5" });
    expect(await runner.run(j)).toBe("Codex read “Tell me about embers.”. 2 cards (board_list)");
    const [seen] = fake.seen();
    expect(seen).toMatchObject({ kind: "codex", system: `${SYSTEM}\n\n---\n\n`, task: TASK, hasToken: true, tokenInArgs: false, cwdEmpty: true });
    expect(seen.args).toContain(`mcp_servers.team.bearer_token_env_var=${TOKEN_ENV}`);
    expect(seen.args.join(" ")).not.toContain("SECRET-MEMORY-LINE");
    expect(seen.args.at(-1)).toBe("-");
    expect(fs.readdirSync(tmp())).toEqual([]);
  });

  it("a program that is not there, or not signed in, fails with its one sentence and starts nothing", async () => {
    runner = make({ programs: { "claude-code": null, codex: fake.programs.codex } });
    await expect(runner.run(job("claude-code"))).rejects.toThrow("Claude Code is not installed on this computer. Install it, then press Check again in AI Providers.");
    fake.script({ codex: { signedOut: true } });
    await expect(runner.run(job("codex"))).rejects.toThrow("Codex is not signed in. In a terminal, run: codex login");
    expect(fake.seen()).toEqual([]);
    expect(await runner.check()).toEqual({ "claude-code": { state: "missing" }, codex: { state: "signedOut" } });
    // A file that was there at the check and is gone at the run.
    runner = make({ programs: { "claude-code": path.join(folder, "gone", "claude"), codex: null } });
    runner.status = { ...runner.status, "claude-code": { state: "ready" } };
    await expect(runner.run(job("claude-code"))).rejects.toThrow(/Claude Code (is not installed|could not be started)/);
  });

  it("what the program says went wrong is the error, without the token; a sign-in that ran out says so", async () => {
    fake.script({ claude: { fail: "The usage limit of the plan is reached." }, codex: { fail: "Not logged in. Run codex login" } });
    await expect(runner.run(job("claude-code"))).rejects.toThrow("Claude Code could not finish this task: The usage limit of the plan is reached.");
    await expect(runner.run(job("codex"))).rejects.toThrow("Codex is not signed in. In a terminal, run: codex login");
    expect(runner.status.codex).toEqual({ state: "signedOut" });
    expect(fs.readdirSync(tmp())).toEqual([]);
  });

  it("Stop ends the program and what it started; so does the time limit", async () => {
    fake.script({ claude: { hang: true }, codex: { hang: true } });
    const stop = new AbortController();
    const going = runner.run(job("claude-code", { signal: stop.signal }));
    going.catch(() => {});
    expect(await until(() => fake.pids() !== null)).toBe(true);
    const pids = fake.pids()!;
    expect(pids.every(alive)).toBe(true);
    stop.abort();
    await expect(going).rejects.toThrow("You stopped this task.");
    expect(await until(() => !pids.some(alive))).toBe(true);
    expect(fs.readdirSync(tmp())).toEqual([]);

    fs.rmSync(path.join(fake.dir, "pids.json"));
    runner = make({ limitMs: 5000 });
    await expect(runner.run(job("codex"))).rejects.toThrow("Atlas did not finish within 30 minutes.");
    const late = fake.pids() ?? [];
    expect(late).toHaveLength(2);
    expect(await until(() => !late.some(alive))).toBe(true);
  }, 60_000);

  it("signs in with the program's own sign-in (spec section 64): the link, the code, and the end", async () => {
    fake.script({ claude: { signedOut: true }, codex: { signedOut: true } });
    const seen: { phase: string; url: string; code: string; error: string }[] = [];
    await runner.signIn("codex", (s) => seen.push(s));
    expect(await until(() => seen.at(-1)?.phase === "done")).toBe(true);
    expect(seen.find((s) => s.phase === "waiting")).toMatchObject({ url: "https://auth.openai.com/codex/device", code: "X8OU-OVZAQ" });
    expect(runner.status.codex).toEqual({ state: "ready" });

    seen.length = 0;
    await runner.signIn("claude-code", (s) => seen.push(s));
    expect(await until(() => seen.at(-1)?.phase === "waiting")).toBe(true);
    expect(runner.signInCode("not a code")).toBe("That does not look like the code. Copy it again from the page.");
    expect(runner.signInCode(" good#code ")).toBe("");
    expect(await until(() => seen.at(-1)?.phase === "done")).toBe(true);
    expect(runner.signInCode("good#code")).toBe("The sign-in is no longer waiting. Try again.");
  });

  it("a sign-in that is cancelled says nothing more; one that runs out of time says the code has expired", async () => {
    fake.script({ codex: { signedOut: true, signInWaits: true } });
    const seen: { phase: string; error: string }[] = [];
    await runner.signIn("codex", (s) => seen.push(s));
    expect(await until(() => seen.at(-1)?.phase === "waiting")).toBe(true);
    runner.cancelSignIn();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(seen.at(-1)?.phase).toBe("waiting");

    runner = make({ limitMs: 1500 });
    seen.length = 0;
    await runner.signIn("codex", (s) => seen.push(s));
    expect(await until(() => seen.at(-1)?.phase === "failed")).toBe(true);
    expect(seen.at(-1)?.error).toBe("The code has expired. Try again.");
  });
});
