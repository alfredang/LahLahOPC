import { describe, expect, it } from "vitest";
import { MCP_PROTOCOL, McpClient, McpError, mcpToolName } from "../shared/workforce/mcp";
import { serve, type Reply, type Seen } from "./stub";

/** A small MCP server: JSON or event-stream answers, a session id, two pages of tools. */
function mcpServer(opts: { sse?: boolean; version?: string; dropSessionOnce?: boolean; token?: string } = {}) {
  let session = 0;
  let dropped = false;
  const answer = (req: Seen, result: unknown, extra: Record<string, string> = {}): Reply => {
    const message = { jsonrpc: "2.0", id: req.body.id, result };
    if (!opts.sse) return { json: message, headers: extra };
    // Other traffic first (a notification and an answer to someone else), then ours pretty-printed, so
    // its JSON arrives over several data lines that the client must join with newlines. CRLF line ends.
    const ours = JSON.stringify(message, null, 1).split("\n").map((line) => `data: ${line}`).join("\r\n");
    const stream = [
      `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\n`,
      `data: {"jsonrpc":"2.0","id":99999,"result":{"wrong":true}}\n\n`,
      `: a comment\r\nid: 7\r\nevent: message\r\n${ours}\r\n\r\n`,
    ].join("");
    return { text: stream, headers: { "Content-Type": "text/event-stream", ...extra } };
  };
  return serve((req) => {
    if (opts.token && req.headers.authorization !== `Bearer ${opts.token}`) return { status: 401, json: { error: "unauthorized" } };
    const m = req.body?.method;
    if (m === "initialize") return answer(req, { protocolVersion: opts.version ?? req.body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } }, { "Mcp-Session-Id": `session-${++session}` });
    if (opts.dropSessionOnce && !dropped && m === "tools/call") {
      dropped = true;
      return { status: 404, json: { error: "unknown session" } };
    }
    if (req.headers["mcp-session-id"] !== `session-${session}`) return { status: 400, json: { error: "no session" } };
    if (m === "notifications/initialized") return { status: 202 };
    if (m === "tools/list") {
      return req.body.params?.cursor === "page-2"
        ? answer(req, { tools: [{ name: "read_page", inputSchema: { type: "object", properties: { page: { type: "string" } }, required: ["page"] } }] })
        : answer(req, { tools: [{ name: "search", description: "Search the wiki", inputSchema: { type: "object", properties: { q: { type: "string" } } } }], nextCursor: "page-2" });
    }
    if (m === "tools/call") {
      if (req.body.params.name === "fail") return answer(req, { content: [{ type: "text", text: "no such page" }], isError: true });
      if (req.body.params.name === "rpc-error") return { json: { jsonrpc: "2.0", id: req.body.id, error: { code: -32602, message: "Unknown tool" } } };
      return answer(req, { content: [{ type: "text", text: `found ${req.body.params.arguments.q}` }, { type: "image", data: "…" }, { type: "text", text: "second line" }] });
    }
    return { status: 400, json: {} };
  });
}

describe("spec section 10: MCP tool name", () => {
  it("My  Notion! + search → my_notion__search", () => {
    expect(mcpToolName("My  Notion!", "search")).toBe("my_notion__search");
  });
  it("trims, lowercases and cuts the whole name to 64 characters", () => {
    expect(mcpToolName("  DeepWiki ", "read_wiki_structure")).toBe("deepwiki__read_wiki_structure");
    expect(mcpToolName("A".repeat(80), "tool")).toHaveLength(64);
    expect(mcpToolName("GitHub (work) #2", "list")).toBe("github_work_2__list");
  });
});

describe("MCP client over Streamable HTTP", () => {
  for (const sse of [false, true]) {
    it(`initializes, lists every page of tools and calls one (${sse ? "event-stream" : "JSON"} answers)`, async () => {
      const stub = await mcpServer({ sse, version: "2025-03-26" });
      const client = new McpClient(`${stub.url}/mcp`, null, fetch, "4.0.0");
      const tools = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(["search", "read_page"]);
      expect(tools[0]).toEqual({ name: "search", description: "Search the wiki", inputSchema: { type: "object", properties: { q: { type: "string" } } }, readOnly: false });
      expect(await client.callTool("search", { q: "ember" })).toEqual({ text: "found ember\n[image content]\nsecond line", isError: false });
      expect(await client.callTool("fail", {})).toEqual({ text: "no such page", isError: true });

      const [init, note, list1, list2, call] = stub.seen;
      expect(init.body).toEqual({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: "LahLah OPC", version: "4.0.0" } } });
      expect(MCP_PROTOCOL).toBe("2025-06-18");
      expect(init.headers["content-type"]).toBe("application/json");
      expect(init.headers.accept).toBe("application/json, text/event-stream");
      expect(init.headers["mcp-session-id"]).toBeUndefined();
      expect(init.headers.authorization).toBeUndefined();
      expect(note.body).toEqual({ jsonrpc: "2.0", method: "notifications/initialized" }); // a notification has no id
      for (const later of [note, list1, list2, call]) {
        expect(later.headers["mcp-session-id"]).toBe("session-1");
        expect(later.headers["mcp-protocol-version"]).toBe("2025-03-26"); // the version the server answered with
      }
      expect(list2.body.params).toEqual({ cursor: "page-2" });
      expect(call.body.params).toEqual({ name: "search", arguments: { q: "ember" } });
      await stub.close();
    });
  }

  it("sends the bearer token, and explains a refused one", async () => {
    const stub = await mcpServer({ token: "tok-123" });
    await new McpClient(stub.url, "tok-123", fetch, "4").listTools();
    expect(stub.seen.every((r) => r.headers.authorization === "Bearer tok-123")).toBe(true);
    await expect(new McpClient(stub.url, "wrong", fetch, "4").listTools()).rejects.toThrow(/did not accept the saved token/);
    await stub.close();
  });

  it("starts a new session once when the server answers 404 to a request with a session id", async () => {
    const stub = await mcpServer({ dropSessionOnce: true });
    const client = new McpClient(stub.url, null, fetch, "4");
    await client.connect();
    expect((await client.callTool("search", { q: "again" })).text).toContain("found again");
    expect(stub.seen.map((r) => r.body.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "initialize", "notifications/initialized", "tools/call"]);
    expect(stub.seen[5].headers["mcp-session-id"]).toBe("session-2");
    await stub.close();
  });

  it("turns a JSON-RPC error and an unreachable server into a plain error", async () => {
    const stub = await mcpServer();
    const client = new McpClient(stub.url, null, fetch, "4");
    await expect(client.callTool("rpc-error", {})).rejects.toThrow("Unknown tool");
    await stub.close();
    await expect(new McpClient(stub.url, null, fetch, "4").listTools()).rejects.toThrow(McpError);
  });

  it("caps the tool list at 200", async () => {
    const stub = await serve((req) => {
      if (req.body.method === "initialize") return { json: { jsonrpc: "2.0", id: req.body.id, result: { protocolVersion: MCP_PROTOCOL } } };
      if (req.body.method === "tools/list") return { json: { jsonrpc: "2.0", id: req.body.id, result: { tools: Array.from({ length: 150 }, (_, i) => ({ name: `t${req.body.id}_${i}`, inputSchema: { type: "object" } })), nextCursor: "more" } } };
      return { status: 202 };
    });
    expect(await new McpClient(stub.url, null, fetch, "4").listTools()).toHaveLength(200);
    expect(stub.seen.filter((r) => r.body.method === "tools/list")).toHaveLength(2);
    await stub.close();
  });
});
