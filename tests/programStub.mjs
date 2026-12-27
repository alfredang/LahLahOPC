// A small MCP server over standard input and output, for the tests of connectors that are programs.
//   node programStub.mjs [many|broken|silent]
import { spawn } from "node:child_process";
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
    const text = name === "look" ? JSON.stringify({ pid: process.pid, helper: helper.pid, room: process.env.ROOM, key: process.env.ROOM_KEY, leak: process.env.E2E_API_KEY, args: process.argv.slice(2), answered }) : `${name} done ${JSON.stringify(args)}`;
    send({ id: m.id, result: { content: [{ type: "text", text }] } });
  }
});
