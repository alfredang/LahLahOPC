// A stand-in for the Claude Code and Codex programs, for the tests. It never reaches a model or the internet: it
// reads what the app gave it, uses the team's tools at the address it was given, and writes the lines the real
// programs write. What it does is set in script.json beside it; what it saw goes to seen.jsonl.
//   node fakeCli.mjs claude|codex <the program's arguments>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [kind, ...args] = process.argv.slice(2);
const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  } catch {
    return {};
  }
};
const mine = read("script.json")[kind] ?? {};
const after = (flag) => args[args.indexOf(flag) + 1];
const line = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

if (kind === "claude" && args[0] === "auth" && args[1] === "status") {
  if (mine.signedOut) {
    line({ loggedIn: false, authMethod: "none" });
    process.exit(1);
  }
  line({ loggedIn: true, authMethod: "claude.ai", email: "owner@example.test", orgName: "Made-up Org", subscriptionType: "max" });
  process.exit(0);
}
if (kind === "codex" && args[0] === "login" && args[1] === "status") {
  console.error(mine.signedOut ? "Not logged in" : "Logged in using ChatGPT");
  process.exit(mine.signedOut ? 1 : 0);
}

// The program's own sign-in (spec section 64). It ends signed in; with `signInWaits` Codex waits to be stopped.
const signedIn = () => {
  const all = read("script.json");
  if (all[kind]) delete all[kind].signedOut;
  fs.writeFileSync(path.join(dir, "script.json"), JSON.stringify(all));
};
if (kind === "claude" && args[0] === "auth" && args[1] === "login") {
  process.stdout.write("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > ");
  for await (const chunk of process.stdin) {
    if (String(chunk).trim() !== "good#code") process.exit(1);
    signedIn();
    process.exit(0);
  }
}
if (kind === "codex" && args[0] === "login" && args[1] === "--device-auth") {
  process.stdout.write("1. Open this link\n   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n2. Enter this one-time code\n   \u001b[94mX8OU-OVZAQ\u001b[0m\n");
  await new Promise((resolve) => setTimeout(resolve, mine.signInWaits ? 600_000 : 300));
  signedIn();
  process.exit(0);
}

// What the account has connected (spec section 52).
if (kind === "claude" && args[0] === "mcp" && args[1] === "list") {
  process.stdout.write(`Checking MCP server health…\n\n${mine.mcpList ?? ""}`);
  process.exit(0);
}
if (kind === "codex" && args[0] === "app-server") {
  let buffer = "";
  for await (const chunk of process.stdin) {
    buffer += chunk;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      if (message.method === "initialize") line({ id: message.id, result: { userAgent: "fake" } });
      else if (message.method === "app/list") line({ id: message.id, result: { data: mine.apps ?? [], nextCursor: null } });
    }
  }
  process.exit(0);
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const stdin = Buffer.concat(chunks).toString("utf8");

let url = "", token = "", system = "", task = stdin;
if (kind === "claude") {
  const server = JSON.parse(fs.readFileSync(after("--mcp-config"), "utf8")).mcpServers.team;
  url = server.url;
  token = server.headers.Authorization.replace(/^Bearer /, "");
  system = fs.readFileSync(after("--system-prompt-file"), "utf8");
} else {
  url = args.find((a) => a.startsWith("mcp_servers.team.url="))?.slice("mcp_servers.team.url=".length) ?? "";
  token = process.env[args.find((a) => a.startsWith("mcp_servers.team.bearer_token_env_var="))?.split("=")[1] ?? ""] ?? "";
  const cutAt = stdin.lastIndexOf("# The task\n\n");
  system = stdin.slice(0, cutAt);
  task = stdin.slice(cutAt + "# The task\n\n".length);
}

let id = 0;
const rpc = async (method, params, notify = false) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++id }), method, params }),
  });
  const text = await res.text();
  return text ? JSON.parse(text).result : undefined;
};
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: `fake-${kind}`, version: "0" } });
await rpc("notifications/initialized", {}, true);
const tools = (await rpc("tools/list", {})).tools.map((t) => t.name);

fs.appendFileSync(path.join(dir, "seen.jsonl"), `${JSON.stringify({
  kind, args, stdin, system, task, url, tools, cwd: process.cwd(), cwdEmpty: fs.readdirSync(process.cwd()).length === 0,
  hasToken: token.length > 0, tokenInArgs: token.length > 0 && args.some((a) => a.includes(token)),
  apiKeyInEnv: Boolean(process.env.ANTHROPIC_API_KEY),
  waitsForTools: process.env.MCP_CONNECTION_NONBLOCKING === "0",
})}\n`);

if (mine.hang) {
  // A child of its own, to show that Stop ends the whole tree.
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "pids.json"), JSON.stringify([process.pid, child.pid]));
  await new Promise(() => {});
}

const results = [];
for (const call of mine.calls ?? []) {
  const result = await rpc("tools/call", { name: call.name, arguments: call.input ?? {} });
  results.push(`${result.isError ? "Error: " : ""}${result.content.map((c) => c.text).join("")}`);
}
// Calls to the account's connectors. Claude Code asks the app's check first, as the real one does; a refused call is not made.
const used = [];
if (kind === "claude" && args.includes("--permission-prompt-tool")) {
  for (const call of mine.accountCalls ?? []) {
    const said = JSON.parse((await rpc("tools/call", { name: after("--permission-prompt-tool").split("__").pop(), arguments: { tool_name: call.name, input: call.input ?? {} } })).content[0].text);
    results.push(`${call.name}: ${said.behavior}${said.message ? ` (${said.message})` : ""}`);
    if (said.behavior === "allow") used.push(call);
  }
}
if (mine.fail) {
  if (kind === "claude") line({ type: "result", subtype: "error_during_execution", is_error: true, result: mine.fail });
  else line({ type: "turn.failed", error: { message: mine.fail } });
  process.exit(1);
}
const answer = String(mine.answer ?? `The fake ${kind} read: {task}`).replace("{task}", task.trim().split("\n")[0]).replace("{results}", results.join(" | ")).replace("{tools}", String(tools.length));
if (kind === "claude") {
  line({ type: "system", subtype: "init", tools: tools.map((t) => `mcp__team__${t}`), mcp_servers: [{ name: "team", status: "connected" }] });
  for (const call of used) line({ type: "assistant", message: { content: [{ type: "tool_use", name: call.name, input: call.input ?? {} }] } });
  line({ type: "assistant", message: { content: [{ type: "text", text: answer }] } });
  line({ type: "result", subtype: "success", is_error: false, result: answer });
} else {
  line({ type: "thread.started", thread_id: "made-up" });
  if (args.some((a) => a.startsWith("apps."))) for (const call of mine.appCalls ?? []) {
    line({ type: "item.completed", item: { type: "mcp_tool_call", server: "codex_apps", tool: call.tool, arguments: {}, ...(call.refused ? { status: "failed", error: { message: "MCP tool call requires approval, but approval policy is never" } } : { status: "completed" }) } });
  }
  line({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: answer } });
  line({ type: "turn.completed", usage: {} });
}
