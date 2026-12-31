// A small MCP server over standard input and output, for the tests of connectors that are programs.
//   node programStub.mjs [many|broken|silent|signin]
// signin: a program that signs in by itself (spec section 54). It is signed in once the file its settings name
// holds {"user": "..."}: a test writes that file, as the Microsoft page does for the real program.
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const mode = process.argv[2];
if (mode === "broken") {
  console.error("license file is missing");
  process.exit(3);
}
// Something it started itself, as npx and uv do.
const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
const object = { type: "object", properties: {} };
const tools = mode === "many"
  ? Array.from({ length: 70 }, (_, i) => ({ name: `tool_${i}`, description: i === 42 ? "Paints a fence" : "Something else", inputSchema: object, annotations: { readOnlyHint: i !== 42 } }))
  : [
      { name: "look", description: "Looks at the room", inputSchema: object, annotations: { readOnlyHint: true } },
      { name: "change", description: "Changes the room", inputSchema: { type: "object", properties: { colour: { type: "string" } } } },
    ];
const cache = process.env.MS365_MCP_TOKEN_CACHE_PATH ?? "";
const signedIn = () => {
  try {
    return JSON.parse(fs.readFileSync(cache, "utf8")).user ?? null;
  } catch {
    return null;
  }
};
if (mode === "signin") tools.push(...["login", "verify-login", "logout", "list-accounts", "select-account", "remove-account"].map((name) => ({ name, description: name, inputSchema: object })));
const signIn = {
  login: () => (signedIn() ? { status: "Already logged in", success: true } : { error: "device_code_required", message: 'To sign in, use a web browser to open the page https://login.microsoft.com/device and enter the code C3DMCHRKJ to authenticate.\nAfter login run the "verify login" command' }),
  "verify-login": () => (signedIn() ? { success: true, message: "Login successful", userData: { displayName: "Somebody", userPrincipalName: signedIn() } } : { success: false, message: "Login failed: No valid token found" }),
  logout: () => (fs.rmSync(cache, { force: true }), { message: "Logged out successfully" }),
};
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
let answered = "";
console.log("starting up, not JSON");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === "from-program") answered = m.error?.message ?? "";
  if (m.method === "initialize") {
    send({ id: "from-program", method: "roots/list" });
    send({ id: m.id, result: { protocolVersion: "2025-06-18", capabilities: {} } });
  } else if (m.method === "tools/list") send({ id: m.id, result: { tools } });
  else if (m.method === "tools/call") {
    const { name, arguments: args } = m.params;
    if (args.exit) process.exit(1);
    const text = mode === "signin" && signIn[name] ? JSON.stringify(signIn[name]()) : name === "look" ? JSON.stringify({ cache, keytar: process.env.MS365_MCP_USE_KEYTAR, tenant: process.env.MS365_MCP_TENANT_ID, pid: process.pid, helper: helper.pid, room: process.env.ROOM, key: process.env.ROOM_KEY, leak: process.env.E2E_API_KEY, args: process.argv.slice(2), answered }) : `${name} done ${JSON.stringify(args)}`;
    send({ id: m.id, result: { content: [{ type: "text", text }] } });
  }
});
