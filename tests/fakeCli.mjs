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
if (mine.fail) {
  if (kind === "claude") line({ type: "result", subtype: "error_during_execution", is_error: true, result: mine.fail });
  else line({ type: "turn.failed", error: { message: mine.fail } });
  process.exit(1);
}
const answer = String(mine.answer ?? `The fake ${kind} read: {task}`).replace("{task}", task.trim().split("\n")[0]).replace("{results}", results.join(" | ")).replace("{tools}", String(tools.length));
if (kind === "claude") {
  line({ type: "system", subtype: "init", tools: tools.map((t) => `mcp__team__${t}`), mcp_servers: [{ name: "team", status: "connected" }] });
  line({ type: "assistant", message: { content: [{ type: "text", text: answer }] } });
  line({ type: "result", subtype: "success", is_error: false, result: answer });
} else {
  line({ type: "thread.started", thread_id: "made-up" });
  line({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: answer } });
  line({ type: "turn.completed", usage: {} });
}
