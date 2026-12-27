// Test doubles: a local HTTP server that scripts model answers (the "fake provider"), a local MCP
// server, and an in-memory engine host. Nothing here calls a real API or needs a key.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { emptyData } from "../shared/planner";
import type { PlannerData } from "../shared/types";
import type { EngineHost } from "../shared/workforce/engine";
import { McpError } from "../shared/workforce/mcp";
import { PROVIDERS } from "../shared/workforce/providers";
import { emptyTeam, newMember } from "../shared/workforce/team";
import type { Member, ProviderId, Run, Team } from "../shared/workforce/types";

export interface Seen { method: string; path: string; headers: http.IncomingHttpHeaders; text: string; body: any }
export interface Reply { status?: number; headers?: Record<string, string>; json?: unknown; text?: string }
export interface Stub { url: string; port: number; seen: Seen[]; close(): Promise<void> }

export async function serve(handler: (req: Seen, n: number) => Reply | Promise<Reply>): Promise<Stub> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body: any = undefined;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        // left undefined
      }
      const entry: Seen = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, text, body };
      seen.push(entry);
      const reply = await handler(entry, seen.length);
      const payload = reply.text ?? (reply.json === undefined ? "" : JSON.stringify(reply.json));
      res.writeHead(reply.status ?? 200, { "Content-Type": reply.text !== undefined ? "text/plain" : "application/json", ...reply.headers });
      res.end(payload);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, port, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

// ---- OpenAI-format answers ----
let callNo = 0;
export const toolCall = (name: string, args: unknown, extra: Record<string, unknown> = {}) => ({
  choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${++callNo}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } }], ...extra } }],
});
export const say = (content: string) => ({ choices: [{ message: { role: "assistant", content } }] });
/** The system prompt of an OpenAI-format request. */
export const systemOf = (req: Seen): string => req.body?.messages?.[0]?.content ?? "";
export const toolMessages = (req: Seen): any[] => (req.body?.messages ?? []).filter((m: any) => m.role === "tool");

// ---- Anthropic-format answers ----
export const claude = (stop_reason: string, content: unknown[]) => ({
  id: "msg_stub", type: "message", role: "assistant", model: "stub", content, stop_reason, stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});

// ---- A host that keeps everything in memory ----
export interface FakeHost extends EngineHost { runs: Run[]; current: Team; plannerData: PlannerData; consented: boolean; keys: Partial<Record<ProviderId, string>>; clock: Date }

export function fakeHost(team: Team, baseUrl: string, patch: Partial<FakeHost> = {}): FakeHost {
  const host: FakeHost = {
    runs: [], current: team, plannerData: emptyData(), consented: true, clock: new Date("2026-12-24T02:00:00Z"),
    keys: { openai: "sk-test-dummy-key", anthropic: "sk-ant-test-dummy-key" },
    team: () => host.current,
    setTeam: (t) => void (host.current = t),
    planner: () => host.plannerData,
    setPlanner: (d) => void (host.plannerData = d),
    addRun: (r) => void host.runs.unshift(r),
    updateRun: () => {},
    provider: (id) => ({ apiKey: host.keys[id] ?? null, baseUrl: id === "anthropic" ? baseUrl : `${baseUrl}/v1` }),
    connectorToken: () => null,
    program: () => { throw new McpError("Not set up here."); },
    mayRun: () => false,
    ask: async () => "yes",
    webhookSecret: () => null,
    consent: () => host.consented,
    fetch: (input, init) => fetch(input, init),
    now: () => host.clock,
    deviceName: "TEST-PC",
    appVersion: "4.0.0-test",
    ...patch,
  };
  return host;
}

/** Atlas (coordinator) with reports Nova and Quill, all on the given provider. */
export function trio(provider: ProviderId = "openai", model = "stub-model"): { team: Team; atlas: Member; nova: Member; quill: Member } {
  const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", model: { provider, model, effort: "" } });
  const nova = newMember("agent", { name: "Nova", role: "Researcher", managerId: atlas.id, model: { provider, model, effort: "" } });
  const quill = newMember("agent", { name: "Quill", role: "Writer", managerId: atlas.id, model: { provider, model, effort: "" } });
  return { team: { ...emptyTeam(), company: { name: "Acme", mission: "Ship good work" }, coordinatorId: atlas.id, members: [atlas, nova, quill] }, atlas, nova, quill };
}

export const providerLabels = PROVIDERS.map((p) => p.label);
