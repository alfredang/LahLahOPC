// MCP client over Streamable HTTP (spec section 4): JSON-RPC 2.0 by POST, answers as JSON or as an
// event stream. Only what agents need: initialize, tools/list, tools/call.
import { cut } from "./types";

export const MCP_PROTOCOL = "2025-06-18";
const CONNECT_TIMEOUT = 20_000;
const CALL_TIMEOUT = 120_000;
const MAX_TOOLS = 200;

/** `readOnly`: the server says the tool changes nothing. Not said counts as a change. */
export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean }
export interface McpResult { text: string; isError: boolean }
export class McpError extends Error {}
/** The server answered 401. `refused` is true when it turned down a pasted token. */
export class McpSignInError extends McpError {
  constructor(readonly challenge: string | null, readonly refused: boolean) {
    super(refused ? "This service did not accept the saved token. Go to the Connectors page and paste a new one, or sign in." : "This service needs you to sign in. Go to the Connectors page, press Test, then Sign in.");
  }
}
/** A pasted token, or a sign-in that gives the current token; asked with one just refused, it gives another or null. */
export type McpToken = string | null | ((refused?: string) => Promise<string | null>);

const NOT_HERE = "No MCP server at this address. Check the address; it often ends in /mcp.";
const OLD_SSE = "This server only speaks the old SSE connection, which this app does not support. Ask the service for its Streamable HTTP address; it often ends in /mcp.";
function explain(status: number): string {
  if (status === 403) return "This service refused access. Your account or token may not be allowed to use it.";
  if (status === 404 || status === 405) return NOT_HERE;
  if (status === 429) return "This service is getting too many requests. Wait a minute and try again.";
  if (status >= 500) return `This service has a problem of its own right now (${status}). Try again later.`;
  return `The server did not accept the request (${status}).`;
}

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

/** What an agent needs from an MCP server, however it is reached. */
export interface McpSource {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: unknown): Promise<McpResult>;
}

export abstract class McpBase implements McpSource {
  protected maxTools = MAX_TOOLS;
  abstract connect(): Promise<void>;
  protected abstract request(method: string, params: unknown): Promise<any>;

  async listTools(): Promise<McpTool[]> {
    await this.connect();
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const result = await this.request("tools/list", cursor ? { cursor } : {});
      for (const t of Array.isArray(result?.tools) ? result.tools : []) {
        if (tools.length >= this.maxTools) break;
        if (t && typeof t.name === "string") {
          const schema = t.inputSchema && typeof t.inputSchema === "object" && t.inputSchema.type === "object" ? t.inputSchema : { type: "object", properties: {} };
          tools.push({ name: t.name, description: typeof t.description === "string" ? t.description : "", inputSchema: schema, readOnly: t.annotations?.readOnlyHint === true });
        }
      }
      cursor = typeof result?.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
    } while (cursor && tools.length < this.maxTools);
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

export class McpClient extends McpBase {
  private nextId = 1;
  private session: string | null = null;
  private version: string | null = null;
  private ready = false;

  constructor(private url: string, private token: McpToken, private fetcher: typeof fetch, private appVersion: string) {
    super();
  }

  private headers(token: string | null): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (token) h.Authorization = `Bearer ${token}`;
    if (this.session) h["Mcp-Session-Id"] = this.session;
    if (this.version) h["MCP-Protocol-Version"] = this.version;
    return h;
  }

  private async send(body: unknown, timeout: number, token: string | null): Promise<Response> {
    try {
      return await this.fetcher(this.url, { method: "POST", headers: this.headers(token), body: JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: "error" });
    } catch (e) {
      const name = (e as Error)?.name;
      throw new McpError(name === "TimeoutError" || name === "AbortError" ? `The service did not answer within ${timeout / 1000} seconds. Try again later, or check the address.` : "Could not reach the server. Check the address and your internet connection.");
    }
  }

  private async post(body: unknown, timeout: number): Promise<Response> {
    const signIn = typeof this.token === "function" ? this.token : null;
    const token = signIn ? await signIn() : (this.token as string | null);
    let res = await this.send(body, timeout, token);
    if (res.status === 401 && signIn && token) {
      // The sign-in ran out: renew it, once, and ask again.
      const next = await signIn(token);
      if (next) {
        await res.body?.cancel().catch(() => {});
        res = await this.send(body, timeout, next);
      }
    }
    if (res.status !== 401) return res;
    await res.body?.cancel().catch(() => {});
    throw new McpSignInError(res.headers.get("www-authenticate"), !signIn && !!token);
  }

  /** A server of the older transport refuses the POST and answers a GET with an event stream. */
  private async isOldSse(): Promise<boolean> {
    try {
      const token = typeof this.token === "function" ? await this.token() : this.token;
      const res = await this.fetcher(this.url, { headers: { ...this.headers(token), Accept: "text/event-stream" }, signal: AbortSignal.timeout(5000), redirect: "error" });
      await res.body?.cancel().catch(() => {});
      return res.ok && (res.headers.get("content-type") ?? "").includes("text/event-stream");
    } catch {
      return false;
    }
  }

  protected async request(method: string, params: unknown, timeout = CALL_TIMEOUT, retry = true): Promise<any> {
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
      if (method === "initialize" && [400, 404, 405].includes(res.status) && (await this.isOldSse())) throw new McpError(OLD_SSE);
      throw new McpError(explain(res.status));
    }
    if (method === "initialize") this.session = res.headers.get("mcp-session-id");
    const type = res.headers.get("content-type") ?? "";
    const msg = type.includes("text/event-stream") ? await fromEventStream(res, id) : await res.json().catch(() => { throw new McpError("This address answered, but not as an MCP server. Check the address; it often ends in /mcp."); });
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
}
