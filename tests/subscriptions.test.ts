// What an agent runs on (spec section 15): the pure parts, with Windows-shaped inputs, and the engine's branch
// against a host that stands in for the program. Nothing here starts a program or reaches a model.
import { describe, expect, it } from "vitest";
import { Engine, MAX_CLI_TOOL_CALLS, RunFailure, TOO_MANY_CALLS, type SubscriptionJob } from "../shared/workforce/engine";
import { applyOp } from "../shared/workforce/ops";
import {
  ArgumentError, statusText, TOKEN_ENV, claudeArgs, claudeMcpConfig, claudeStatus, cmdQuote, codexArgs, codexInput, codexStatus, findProgram, meansSignedOut, notInstalled, notReady,
  notSignedIn, pathFor, readClaude, readCodex, runnerOf, runsOn, searchFolders, startOf, stopCommand, subscriptionModel, tookTooLong, type Computer,
} from "../shared/workforce/subscriptions";
import { agentsOffModel, emptyTeam, newMember, parseTeam, serializeTeam, setAgentsModel } from "../shared/workforce/team";
import { fakeHost, say, serve, trio } from "./stub";

const windows = (files: string[], env: Record<string, string> = {}): Computer => ({
  platform: "win32",
  home: "C:\\Users\\Mei Lin",
  env: { Path: "C:\\Program Files\\nodejs;C:\\Users\\Mei Lin\\AppData\\Roaming\\npm", PATHEXT: ".COM;.EXE;.BAT;.CMD", APPDATA: "C:\\Users\\Mei Lin\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Mei Lin\\AppData\\Local", ProgramFiles: "C:\\Program Files", ...env },
  exists: (file) => files.some((f) => f.toLowerCase() === file.toLowerCase()),
});
const mac = (files: string[], path = "/usr/bin:/bin", versions: string[] = []): Computer => ({
  platform: "darwin", home: "/Users/mei", env: { PATH: path }, exists: (file) => files.includes(file), list: (folder) => (folder === "/Users/mei/.nvm/versions/node" ? versions : []),
});

describe("spec section 15: the value of `runner`", () => {
  it("is api, claude-code or codex; anything else counts as api and is kept in the file", () => {
    expect([runnerOf("claude-code"), runnerOf("codex"), runnerOf("api"), runnerOf("hermes"), runnerOf(undefined), runnerOf(3)]).toEqual(["claude-code", "codex", "api", "api", "api", "api"]);
    const team = { ...emptyTeam(), members: [newMember("human", { name: "Mei" }), newMember("agent", { name: "Atlas", runner: "hermes" }), newMember("agent", { name: "Nova", runner: "codex" })] };
    const back = parseTeam(serializeTeam(team));
    expect(back.members.map((m) => m.runner)).toEqual(["api", "hermes", "codex"]);
  });

  it("a card says what the agent runs on", () => {
    expect(runsOn({ runner: "api", model: { provider: "anthropic", model: "claude-haiku-5-5" } })).toBe("Claude · Claude Haiku 5.5");
    expect(runsOn({ runner: "claude-code", model: { provider: "anthropic", model: "claude-haiku-5-5" } })).toBe("Claude subscription · Claude Haiku 5.5");
    expect(runsOn({ runner: "codex", model: { provider: "anthropic", model: "claude-haiku-5-5" } })).toBe("ChatGPT subscription");
    expect(runsOn({ runner: "codex", model: { provider: "openai", model: "gpt-6.2-sol" } })).toBe("ChatGPT subscription · GPT-6.2 Sol");
    expect(runsOn({ model: { provider: "openrouter", model: "" } })).toBe("OpenRouter · no model chosen");
  });

  it("the model is passed on only when it is one of the subscription's own provider", () => {
    expect(subscriptionModel("codex", { provider: "anthropic", model: "claude-haiku-5-5" })).toBe("");
    expect(subscriptionModel("codex", { provider: "openai", model: " gpt-5.5 " })).toBe("gpt-5.5");
    expect(subscriptionModel("claude-code", { provider: "openai", model: "gpt-5.5" })).toBe("");
    expect(codexArgs({ url: "http://127.0.0.1:5000/mcp", folder: "/tmp/w", model: "" })).not.toContain("-m");
    const args = codexArgs({ url: "http://127.0.0.1:5000/mcp", folder: "/tmp/w", model: "gpt-5.5" });
    expect(args.slice(args.indexOf("-m"), args.indexOf("-m") + 2)).toEqual(["-m", "gpt-5.5"]);
  });

  it("the sentences for a program that is missing or signed out", () => {
    expect(notInstalled("claude-code")).toBe("Claude Code is not installed on this computer. Install it, then press Check again in Settings ▸ AI subscriptions.");
    expect(notSignedIn("claude-code")).toBe("Claude Code is not signed in. In a terminal, run: claude auth login");
    expect(notInstalled("codex")).toBe("Codex is not installed on this computer. Install it, then press Check again in Settings ▸ AI subscriptions.");
    expect(notSignedIn("codex")).toBe("Codex is not signed in. In a terminal, run: codex login");
    expect(tookTooLong("Atlas")).toBe("Atlas did not finish within 30 minutes.");
    expect(notReady("codex", { state: "ready" })).toBe("");
    expect(notReady("codex", { state: "signedOut" })).toBe(notSignedIn("codex"));
    expect(notReady("codex", undefined)).toBe(notInstalled("codex"));
    expect(statusText("claude-code", undefined)).toBe("Not installed");
    expect(statusText("codex", { state: "missing" })).toBe("Not installed");
    expect(statusText("codex", { state: "signedOut" })).toBe("Not signed in");
    expect(statusText("claude-code", { state: "ready", plan: "Max" })).toBe("Signed in, Max plan");
    expect(statusText("codex", { state: "ready" })).toBe("Signed in with ChatGPT");
    expect(statusText("claude-code", claudeStatus('{"loggedIn":true}'))).toBe("Signed in, without a subscription");
    expect(statusText("codex", codexStatus("Logged in using an API key - sk-x", 0))).toBe("Signed in with an API key, not a subscription");
  });
  it("gives the programs their own tools only with full access", () => {
    const locked = claudeArgs({ systemFile: "s", mcpFile: "m", model: "", effort: "" });
    const open = claudeArgs({ systemFile: "s", mcpFile: "m", model: "", effort: "", fullAccess: true });
    expect(locked).toContain("dontAsk");
    expect(locked.join(" ")).toContain("--tools  --allowedTools mcp__team");
    expect(open).toContain("bypassPermissions");
    expect(open).not.toContain("--tools");
    expect(open).toContain("--strict-mcp-config");
    const url = "http://127.0.0.1:5000/mcp";
    const shut = codexArgs({ url, folder: "/w", model: "" }), wide = codexArgs({ url, folder: "/w", model: "", fullAccess: true });
    expect(shut.join(" ")).toContain("-s read-only");
    expect(shut).toContain("shell_tool");
    expect(shut).toContain("web_search=disabled");
    expect(wide.join(" ")).toContain("-s danger-full-access");
    expect(wide).not.toContain("shell_tool");
    expect(wide).not.toContain("web_search=disabled");
    expect(wide).toContain("--ignore-user-config");
  });
});

describe("spec section 15: finding the program", () => {
  it("Windows: the .cmd file npm writes, in a folder on PATH with a space in its name", () => {
    const c = windows(["C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex.cmd", "C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex"]);
    expect(findProgram("codex", c)).toBe("C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex.cmd");
    expect(findProgram("claude", c)).toBeNull();
  });

  it("Windows: the native installer's folder is searched although it is not on PATH", () => {
    const c = windows(["C:\\Users\\Mei Lin\\.local\\bin\\claude.exe"], { Path: "" });
    expect(findProgram("claude", c)).toBe("C:\\Users\\Mei Lin\\.local\\bin\\claude.exe");
  });

  it("Windows: a .exe is preferred to a .cmd in the same folder, PATH comes before the usual places, and the variable's case does not matter", () => {
    const npm = "C:\\Users\\Mei Lin\\AppData\\Roaming\\npm";
    expect(findProgram("claude", windows([`${npm}\\claude.cmd`, `${npm}\\claude.exe`]))).toBe(`${npm}\\claude.exe`);
    expect(findProgram("claude", windows([`${npm}\\claude.cmd`, "C:\\Users\\Mei Lin\\.local\\bin\\claude.exe"]))).toBe(`${npm}\\claude.cmd`);
    expect(findProgram("codex", windows(["D:\\tools\\codex.exe"], { Path: "", PATH: '"D:\\tools";C:\\Windows' }))).toBe("D:\\tools\\codex.exe");
    // A file without an ending is not a program on Windows.
    expect(findProgram("codex", windows([`${npm}\\codex`]))).toBeNull();
    // Without the variables the folders come from the home folder.
    expect(searchFolders({ platform: "win32", home: "C:\\Users\\Mei Lin", env: {}, exists: () => false })).toEqual(expect.arrayContaining(["C:\\Users\\Mei Lin\\.local\\bin", "C:\\Users\\Mei Lin\\AppData\\Roaming\\npm", "C:\\Users\\Mei Lin\\AppData\\Local\\Microsoft\\WinGet\\Links"]));
  });

  it("Mac: an app started from the Dock has a short PATH, so the usual places are searched too", () => {
    expect(findProgram("claude", mac(["/Users/mei/.local/bin/claude"]))).toBe("/Users/mei/.local/bin/claude");
    expect(findProgram("codex", mac(["/opt/homebrew/bin/codex"]))).toBe("/opt/homebrew/bin/codex");
    expect(findProgram("codex", mac(["/Users/mei/.nvm/versions/node/v24.1.0/bin/codex"], "/usr/bin", ["v22.0.0", "v24.1.0"]))).toBe("/Users/mei/.nvm/versions/node/v24.1.0/bin/codex");
    expect(findProgram("codex", mac([]))).toBeNull();
    // The program's own folder comes first, so a script that starts with `node` finds the node beside it.
    expect(pathFor("/opt/homebrew/bin/codex", mac([])).split(":").slice(0, 3)).toEqual(["/opt/homebrew/bin", "/usr/bin", "/bin"]);
    expect(pathFor("C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex.cmd", windows([])).split(";")[0]).toBe("C:\\Users\\Mei Lin\\AppData\\Roaming\\npm");
  });
});

describe("spec section 15: nothing long or secret is on the command line", () => {
  const SYSTEM = "You are Atlas, Coordinator at Acme.", TASK = "Tell me about embers.", TOKEN = "a".repeat(64);

  it("Claude Code gets files and flags only; its own tools are off", () => {
    const args = claudeArgs({ systemFile: "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\system.txt", mcpFile: "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\mcp.json", model: "claude-haiku-5-5", effort: "high" });
    expect(args).toEqual([
      "-p", "--verbose", "--output-format", "stream-json", "--no-session-persistence",
      "--system-prompt-file", "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\system.txt",
      "--mcp-config", "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\mcp.json", "--strict-mcp-config",
      "--setting-sources", "", "--tools", "", "--allowedTools", "mcp__team", "--permission-mode", "dontAsk", "--disable-slash-commands",
      "--model", "claude-haiku-5-5", "--effort", "high",
    ]);
    expect(args.join(" ")).not.toContain(SYSTEM);
    expect(claudeArgs({ systemFile: "s", mcpFile: "m", model: "", effort: "high" })).not.toContain("--effort");
    // The token is in the file, which only the owner can read.
    expect(JSON.parse(claudeMcpConfig("http://127.0.0.1:5000/mcp", TOKEN))).toEqual({ mcpServers: { team: { type: "http", url: "http://127.0.0.1:5000/mcp", headers: { Authorization: `Bearer ${TOKEN}` } } } });
  });

  it("Codex gets the address and the name of the variable that holds the token, never the token; the prompt is its standard input", () => {
    const args = codexArgs({ url: "http://127.0.0.1:50123/mcp", folder: "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\work", model: "gpt-5.5" });
    expect(args).toEqual([
      "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", "-C", "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\work",
      "--disable", "shell_tool", "--disable", "plugins", "--disable", "apps", "-m", "gpt-5.5",
      "-c", "approval_policy=never", "-c", "web_search=disabled",
      "-c", "mcp_servers.team.url=http://127.0.0.1:50123/mcp", "-c", `mcp_servers.team.bearer_token_env_var=${TOKEN_ENV}`,
      "-c", "mcp_servers.team.default_tools_approval_mode=approve", "-c", "mcp_servers.team.tool_timeout_sec=1800", "-",
    ]);
    expect(args.at(-1)).toBe("-");
    expect(codexInput(SYSTEM, TASK)).toBe(`${SYSTEM}\n\n---\n\n# The task\n\n${TASK}`);
    // Only an address of this computer is ever handed over.
    expect(() => codexArgs({ url: "http://example.test:80/mcp", folder: "w", model: "" })).toThrow(ArgumentError);
    expect(() => codexArgs({ url: 'http://127.0.0.1:1/mcp" & calc', folder: "w", model: "" })).toThrow(ArgumentError);
  });

  it("a model id with a character a shell reads is refused on every computer", () => {
    for (const bad of ["gpt & calc", 'x"y', "a%PATH%", "a\nb", "-rf", "$(id)", "a;b", "a|b"]) {
      expect(() => claudeArgs({ systemFile: "s", mcpFile: "m", model: bad, effort: "" }), bad).toThrow(ArgumentError);
      expect(() => codexArgs({ url: "http://127.0.0.1:1/mcp", folder: "w", model: bad }), bad).toThrow(ArgumentError);
    }
    expect(claudeArgs({ systemFile: "s", mcpFile: "m", model: "claude-opus-5-6[1m]", effort: "" })).toContain("claude-opus-5-6[1m]");
    expect(codexArgs({ url: "http://127.0.0.1:1/mcp", folder: "w", model: "openai/gpt-5.5:free" })).toContain("openai/gpt-5.5:free");
  });
});

describe("spec section 15: starting the program on Windows", () => {
  it("a .exe is started directly, with its arguments as a list: no shell reads them", () => {
    const start = startOf("C:\\Users\\Mei Lin\\.local\\bin\\claude.exe", ["-p", "--tools", ""], "win32", "C:\\Windows\\System32\\cmd.exe");
    expect(start).toEqual({ file: "C:\\Users\\Mei Lin\\.local\\bin\\claude.exe", args: ["-p", "--tools", ""], verbatim: false });
    expect(startOf("/Users/mei/.local/bin/claude", ["-p"], "darwin")).toEqual({ file: "/Users/mei/.local/bin/claude", args: ["-p"], verbatim: false });
    // A file that ends in .cmd on a Mac is just a file.
    expect(startOf("/tmp/odd.cmd", [], "darwin").file).toBe("/tmp/odd.cmd");
  });

  it("a .cmd file is started through cmd.exe, with every part in quotes and the line passed on as written", () => {
    const start = startOf("C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex.cmd", ["exec", "-C", "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run 1\\work", "-c", "approval_policy=never", "--tools", "", "-"], "win32", "C:\\Windows\\System32\\cmd.exe");
    expect(start.file).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(start.verbatim).toBe(true);
    expect(start.args).toEqual(["/d", "/s", "/c", '""C:\\Users\\Mei Lin\\AppData\\Roaming\\npm\\codex.cmd" "exec" "-C" "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run 1\\work" "-c" "approval_policy=never" "--tools" "" "-""']);
    expect(startOf("C:\\x\\claude.CMD", [], "win32").file).toBe("cmd.exe");
    expect(startOf("C:\\x\\claude.bat", [], "win32").args[3]).toBe('""C:\\x\\claude.bat""');
  });

  it("a part that cmd.exe would read as a command is refused, not passed on", () => {
    for (const bad of ['a"b', "100%", "%PATH%", "wow!", "a\nb", "a\r\nb"]) expect(() => startOf("C:\\x\\codex.cmd", ["exec", bad], "win32"), bad).toThrow(ArgumentError);
    // These mean nothing inside quotes.
    expect(startOf("C:\\x\\codex.cmd", ["a&b", "a|b", "a<b>c", "a^b", "(x)"], "win32").args[3]).toBe('""C:\\x\\codex.cmd" "a&b" "a|b" "a<b>c" "a^b" "(x)""');
    // A last backslash would take the closing quote with it.
    expect(cmdQuote("C:\\Temp\\")).toBe('"C:\\Temp\\\\"');
    expect(cmdQuote("C:\\Temp\\x")).toBe('"C:\\Temp\\x"');
    // The run's real arguments all pass.
    expect(() => startOf("C:\\x\\codex.cmd", codexArgs({ url: "http://127.0.0.1:50123/mcp", folder: "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\lahlah-opc-runs\\run-Ab12\\work", model: "gpt-5.5" }), "win32")).not.toThrow();
    expect(() => startOf("C:\\x\\claude.cmd", claudeArgs({ systemFile: "C:\\Users\\Mei Lin\\AppData\\Local\\Temp\\run-1\\system.txt", mcpFile: "C:\\T\\mcp.json", model: "claude-haiku-5-5", effort: "low" }), "win32")).not.toThrow();
  });

  it("Stop ends the whole tree", () => {
    expect(stopCommand(4312, "win32")).toEqual({ file: "taskkill", args: ["/PID", "4312", "/T", "/F"] });
    expect(stopCommand(4312, "darwin")).toEqual({ group: 4312 });
  });
});

describe("spec section 15: reading what the program wrote", () => {
  it("Claude Code: the result line is the answer", () => {
    const lines = [
      '{"type":"system","subtype":"init","tools":["mcp__team__board_list"]}',
      "not json",
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look."},{"type":"tool_use","name":"mcp__team__board_list","input":{}}]}}',
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Two cards are open."}]}}',
      '{"type":"result","subtype":"success","is_error":false,"result":"Two cards are open."}',
    ];
    expect(readClaude(lines)).toEqual({ answer: "Two cards are open.", error: "" });
    expect(readClaude(lines.slice(0, 4))).toEqual({ answer: "Two cards are open.", error: "" });
    expect(readClaude(['{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}'])).toEqual({ answer: "", error: "Not logged in · Please run /login" });
    expect(readClaude(['{"type":"result","subtype":"error_max_turns","is_error":false}'])).toEqual({ answer: "", error: "error max turns" });
    expect(readClaude([])).toEqual({ answer: "", error: "" });
  });

  it("Codex: the last message of the agent is the answer; a failed turn is an error", () => {
    expect(readCodex(['{"type":"thread.started"}', '{"type":"item.completed","item":{"type":"reasoning","text":"hm"}}', '{"type":"item.completed","item":{"type":"agent_message","text":"First."}}', '{"type":"item.completed","item":{"type":"agent_message","text":"Done: 4."}}', '{"type":"turn.completed"}'])).toEqual({ answer: "Done: 4.", error: "" });
    expect(readCodex(['{"type":"item.completed","item":{"type":"agent_message","text":"Half"}}', '{"type":"turn.failed","error":{"message":"usage limit reached"}}'])).toEqual({ answer: "", error: "usage limit reached" });
    expect(readCodex(['{"type":"error","message":"stream disconnected"}', '{"type":"item.completed","item":{"type":"agent_message","text":"Fine."}}', '{"type":"turn.completed"}'])).toEqual({ answer: "Fine.", error: "" });
  });

  it("knows when the program asks for a sign-in", () => {
    for (const text of ["Not logged in · Please run /login", "Invalid API key · Please run /login", "ERROR: Not logged in. Run codex login", "401 Unauthorized", "Your OAuth token has expired"]) expect(meansSignedOut(text), text).toBe(true);
    for (const text of ["usage limit reached", "The model is overloaded", ""]) expect(meansSignedOut(text), text).toBe(false);
  });

  it("the check keeps only signed in or not, and the plan's name", () => {
    const status = claudeStatus('{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"owner@example.test","orgId":"made-up","orgName":"Made-up Org","subscriptionType":"max"}');
    expect(status).toEqual({ state: "ready", plan: "Max" });
    expect(JSON.stringify(status)).not.toMatch(/example|Made-up/);
    expect(claudeStatus('{"loggedIn":false}')).toEqual({ state: "signedOut" });
    expect(claudeStatus("")).toEqual({ state: "signedOut" });
    expect(claudeStatus('{"loggedIn":true,"authMethod":"api_key"}').state).toBe("ready");
    expect(claudeStatus('{"loggedIn":true,"authMethod":"api_key"}').note).toMatch(/without a subscription/);
    expect(codexStatus("Logged in using ChatGPT\n", 0)).toEqual({ state: "ready" });
    expect(codexStatus("Not logged in\n", 1)).toEqual({ state: "signedOut" });
    expect(codexStatus("Not logged in\n", 0)).toEqual({ state: "signedOut" });
    const key = codexStatus("Logged in using an API key - sk-made***up\n", 0);
    expect(key.state).toBe("ready");
    expect(JSON.stringify(key)).not.toContain("sk-");
  });
});

describe("spec section 15: the engine", () => {
  const onSubscription = (kind: string) => {
    const t = trio("anthropic", "claude-haiku-5-5");
    const team = { ...t.team, members: t.team.members.map((m) => ({ ...m, runner: kind })) };
    return { ...t, team };
  };

  it("an agent on a subscription runs through the program: no key is asked for, its answer is the output, a tool it calls is a step", async () => {
    const { team, atlas } = onSubscription("claude-code");
    const jobs: SubscriptionJob[] = [];
    const host = fakeHost(team, "http://127.0.0.1:9", {
      keys: {},
      subscription: async (job) => {
        jobs.push(job);
        const list = await job.call("board_add", { title: "Follow up on embers" });
        return `Done. ${list.text}`;
      },
    });
    const run = await new Engine(host).start(atlas.id, "Tell me about embers.", "task").done;
    expect(run).toMatchObject({ status: "succeeded", error: "" });
    expect(run.output).toMatch(/^Done\. /);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: "claude-code", name: "Atlas", input: "Tell me about embers.", model: "claude-haiku-5-5" });
    expect(jobs[0].system.startsWith("You are Atlas,")).toBe(true);
    expect(jobs[0].tools.map((t) => t.name)).toEqual(expect.arrayContaining(["delegate_task", "board_add", "planner_list", "remember"]));
    expect(run.steps.map((s) => s.kind)).toContain("tool");
    expect(host.current.cards.map((c) => c.title)).toEqual(["Follow up on embers"]);
  });

  it("a hand-off from a subscription agent runs the other agent, on whatever that one runs on", async () => {
    const t = trio("openai", "stub-model");
    const stub = await serve(() => ({ json: say("Nova: three facts.") }));
    try {
      const team = { ...t.team, members: t.team.members.map((m) => (m.id === t.atlas.id ? { ...m, runner: "codex" } : m)) };
      const host = fakeHost(team, stub.url, { subscription: async (job) => `Atlas heard: ${(await job.call("delegate_task", { to: "nova", task: "Find three facts." })).text}` });
      const run = await new Engine(host).start(t.atlas.id, "Tell me about embers.", "task").done;
      expect(run.output).toBe("Atlas heard: Nova: three facts.");
      // Atlas's model is not OpenAI's own id list here, but its provider is: it is passed on.
      expect(host.runs.find((r) => r.parentRunId === run.id)).toMatchObject({ memberId: t.nova.id, status: "succeeded" });
      expect(run.steps.some((s) => s.kind === "handoff")).toBe(true);
    } finally {
      await stub.close();
    }
  });

  it("a phone has no such program: the agent runs on its model with an API key", async () => {
    const { team, atlas } = onSubscription("claude-code");
    const run = await new Engine(fakeHost(team, "http://127.0.0.1:9", { keys: {} })).start(atlas.id, "Hello", "task").done;
    expect(run).toMatchObject({ status: "failed", error: "Add a Claude API key in Settings ▸ AI models." });
  });

  it("a program that is missing fails the run with the one sentence, and consent is still needed", async () => {
    const { team, atlas } = onSubscription("codex");
    const host = fakeHost(team, "http://127.0.0.1:9", { keys: {}, subscription: async () => { throw new RunFailure("Codex is not installed on this computer. Install it, then press Check again in Settings ▸ AI subscriptions."); } });
    expect(await new Engine(host).start(atlas.id, "Hello", "task").done).toMatchObject({ status: "failed", error: "Codex is not installed on this computer. Install it, then press Check again in Settings ▸ AI subscriptions." });
    host.consented = false;
    expect((await new Engine(host).start(atlas.id, "Hello", "task").done).error).toMatch(/consent/);
  });

  it("Codex with a Claude model is started without a model", async () => {
    const { team, atlas } = onSubscription("codex");
    let seen: SubscriptionJob | null = null;
    const host = fakeHost(team, "http://127.0.0.1:9", { subscription: async (job) => ((seen = job), "ok") });
    await new Engine(host).start(atlas.id, "Hello", "task").done;
    expect(seen).toMatchObject({ kind: "codex", model: "", effort: "" });
  });

  it("Stop ends the run at once, and the tool calls of one task have a limit", async () => {
    const { team, atlas } = onSubscription("claude-code");
    const stop = new AbortController();
    const host = fakeHost(team, "http://127.0.0.1:9", { subscription: (job) => new Promise((_, reject) => job.signal?.addEventListener("abort", () => reject(new Error("killed")))) });
    const going = new Engine(host).start(atlas.id, "Hello", "task", { signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    expect(await going.done).toMatchObject({ status: "failed", error: "You stopped this task." });

    let last = "";
    const many = fakeHost(team, "http://127.0.0.1:9", {
      subscription: async (job) => {
        for (let i = 0; i <= MAX_CLI_TOOL_CALLS; i++) last = (await job.call("board_list", {})).text;
        return "ok";
      },
    });
    const run = await new Engine(many).start(atlas.id, "Hello", "task").done;
    expect(last).toBe(TOO_MANY_CALLS);
    expect(run.steps.filter((s) => s.kind === "tool")).toHaveLength(MAX_CLI_TOOL_CALLS);
  });
});

describe("spec section 15: what new agents run on", () => {
  it("an operation that makes agents puts them on the device's choice; one saved from the editor keeps its own", () => {
    const made = applyOp(emptyTeam(), { type: "team.start" } as never, null, "claude-code");
    expect(made.ok && made.team.members.filter((m) => m.kind === "agent").every((m) => m.runner === "claude-code")).toBe(true);
    expect(made.ok && made.team.members.filter((m) => m.kind === "human").every((m) => m.runner === "api")).toBe(true);
    const plain = applyOp(emptyTeam(), { type: "team.start" } as never);
    expect(plain.ok && plain.team.members.every((m) => m.runner === "api")).toBe(true);
  });

  it("“use for all AI agents” sets what they run on with the model, and leaves it alone when it is not named", () => {
    const { team } = trio("openai", "gpt-6.2-sol");
    const to = { provider: "anthropic" as const, model: "claude-haiku-5-5" };
    expect(agentsOffModel(setAgentsModel(team, to), to)).toEqual([]);
    expect(agentsOffModel(setAgentsModel(team, to), to, "claude-code").map((m) => m.name)).toEqual(["Atlas", "Nova", "Quill"]);
    const next = applyOp(team, { type: "members.model", model: to, runner: "claude-code" });
    expect(next.ok && next.team.members.filter((m) => m.kind === "agent").map((m) => m.runner)).toEqual(["claude-code", "claude-code", "claude-code"]);
    const back = applyOp(next.ok ? next.team : team, { type: "members.model", model: to });
    expect(back.ok && back.team.members.filter((m) => m.kind === "agent").map((m) => m.runner)).toEqual(["claude-code", "claude-code", "claude-code"]);
    const api = applyOp(next.ok ? next.team : team, { type: "members.model", model: to, runner: "nonsense" });
    expect(api.ok && api.team.members.filter((m) => m.kind === "agent").map((m) => m.runner)).toEqual(["api", "api", "api"]);
  });
});
