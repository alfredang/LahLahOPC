// MCP client over Streamable HTTP (spec section 4): JSON-RPC 2.0 by POST, answers as JSON or as an
// event stream. Only what agents need: initialize, tools/list, tools/call.
import { cut } from "./types";

export const MCP_PROTOCOL = "2025-06-18";
const CONNECT_TIMEOUT = 20_000;
const CALL_TIMEOUT = 120_000;
const MAX_TOOLS = 200;

export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown> }
export interface McpResult { text: string; isError: boolean }
export class McpError extends Error {}

/** `<slug>__<tool>`: the connector name lowercased, other characters collapsed to "_", cut to 64 characters. */
export function mcpToolName(connectorName: string, tool: string): string {
  const slug = connectorName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `${slug}__${tool}`.slice(0, 64);
}

/** Reads a text/event-stream body and returns the JSON-RPC message whose id matches. */
async function fromEventStream(res: Response, id: number): Promise<any> {
  const reader = res.body?.getReader();
  if (!reader) throw new McpError("The server sent an empty answer.");
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const dispatch = (): any => {
    if (!data.length) return undefined;
    const payload = data.join("\n");
    data = [];
    try {
      const msg = JSON.parse(payload);
      for (const m of Array.isArray(msg) ? msg : [msg]) if (m && m.id === id && ("result" in m || "error" in m)) return m;
    } catch {
      // Not JSON: not for us.
    }
    return undefined;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + "\n\n" : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line === "") {
          const found = dispatch();
          if (found) return found;
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        }
      }
      if (done) break;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  throw new McpError("The server closed the stream without answering.");
}

export class McpClient {
  private nextId = 1;
  private session: string | null = null;
  private version: string | null = null;
  private ready = false;

  constructor(private url: string, private token: string | null, private fetcher: typeof fetch, private appVersion: string) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    if (this.session) h["Mcp-Session-Id"] = this.session;
    if (this.version) h["MCP-Protocol-Version"] = this.version;
    return h;
  }

  private async post(body: unknown, timeout: number): Promise<Response> {
    try {
      return await this.fetcher(this.url, { method: "POST", headers: this.headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: "error" });
    } catch (e) {
      const name = (e as Error)?.name;
      throw new McpError(name === "TimeoutError" || name === "AbortError" ? `No answer within ${timeout / 1000} seconds.` : "Could not reach the server.");
    }
  }

  private async request(method: string, params: unknown, timeout = CALL_TIMEOUT, retry = true): Promise<any> {
    const id = this.nextId++;
    const hadSession = this.session !== null;
    const res = await this.post({ jsonrpc: "2.0", id, method, params }, timeout);
    if (res.status === 404 && hadSession && retry && method !== "initialize") {
      // The session ended: start a new one, once, and ask again.
      await res.body?.cancel().catch(() => {});
      this.ready = false;
      this.session = null;
      await this.connect();
      return this.request(method, params, timeout, false);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new McpError(`The server answered ${res.status}${res.status === 401 || res.status === 403 ? ". Check the connector's token." : "."}`);
    }
    if (method === "initialize") this.session = res.headers.get("mcp-session-id");
    const type = res.headers.get("content-type") ?? "";
    const msg = type.includes("text/event-stream") ? await fromEventStream(res, id) : await res.json().catch(() => { throw new McpError("The server's answer was not JSON."); });
    if (msg?.error) throw new McpError(cut(String(msg.error.message ?? "The server reported an error."), 500));
    if (!msg || !("result" in msg)) throw new McpError("The server's answer was not a JSON-RPC result.");
    return msg.result;
  }

  /** initialize, then the initialized notification. */
  async connect(): Promise<void> {
    if (this.ready) return;
    this.version = null;
    const result = await this.request("initialize", { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: "LahLah OPC", version: this.appVersion } }, CONNECT_TIMEOUT);
    this.version = typeof result?.protocolVersion === "string" ? result.protocolVersion : MCP_PROTOCOL;
    const res = await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, CONNECT_TIMEOUT);
    await res.body?.cancel().catch(() => {});
    this.ready = true;
  }

  async listTools(): Promise<McpTool[]> {
    await this.connect();
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const result = await this.request("tools/list", cursor ? { cursor } : {});
      for (const t of Array.isArray(result?.tools) ? result.tools : []) {
        if (tools.length >= MAX_TOOLS) break;
        if (t && typeof t.name === "string") {
          const schema = t.inputSchema && typeof t.inputSchema === "object" && t.inputSchema.type === "object" ? t.inputSchema : { type: "object", properties: {} };
          tools.push({ name: t.name, description: typeof t.description === "string" ? t.description : "", inputSchema: schema });
        }
      }
      cursor = typeof result?.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
    } while (cursor && tools.length < MAX_TOOLS);
    return tools;
  }

  async callTool(name: string, args: unknown): Promise<McpResult> {
    await this.connect();
    const result = await this.request("tools/call", { name, arguments: args ?? {} });
    const items: any[] = Array.isArray(result?.content) ? result.content : [];
    const text = items.map((c) => (c?.type === "text" && typeof c.text === "string" ? c.text : `[${String(c?.type ?? "unknown")} content]`)).join("\n");
    return { text, isError: result?.isError === true };
  }
}
