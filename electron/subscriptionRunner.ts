// Runs an agent on the owner's Claude or ChatGPT subscription (spec section 15): starts the Claude Code or Codex
// program, offers it the team's tools on an address of this computer only, and reads its answer.
//
// The app never reads the subscription's sign-in. The system prompt, the task and the run's token are never on a
// command line: they go through standard input, a file only the owner can read, or the environment.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { RunFailure, type SubscriptionJob } from "../shared/workforce/engine";
import type { ToolDef } from "../shared/workforce/providers";
import {
  ArgumentError, MCP_NAME, SUBSCRIPTIONS, SUBSCRIPTION_KINDS, TIME_LIMIT_MINUTES, TOKEN_ENV, TOOL_SECONDS, claudeArgs, claudeMcpConfig, claudeStatus, codexArgs, codexInput,
  codexStatus, countUsage, findProgram, meansSignedOut, noSubscriptions, notInstalled, notSignedIn, pathFor, readClaude, readCodex, startOf, stopCommand, tookTooLong,
  type Computer, type SubscriptionKind, type SubscriptionStates, type SubscriptionStatus,
} from "../shared/workforce/subscriptions";
import { STOPPED, cut } from "../shared/workforce/types";

const BODY_MAX = 4_000_000;
const OUTPUT_MAX = 20_000_000;
const CHECK_MS = 20_000;
const MCP_VERSION = "2025-06-18";

export interface TeamEndpoint { url: string; token: string; close(): Promise<void> }

const sameText = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * The team's tools as an MCP server for one run: 127.0.0.1 only, a port the system picks, and a token made for
 * this run. A request without the token gets 401 and runs nothing. A web page cannot use it: a request that names
 * an origin, or another host than this address, is refused.
 */
export async function openTeamEndpoint(tools: ToolDef[], call: SubscriptionJob["call"], version: string): Promise<TeamEndpoint> {
  const token = crypto.randomBytes(32).toString("hex");
  const answer = (res: http.ServerResponse, status: number, body?: unknown) => {
    const text = body === undefined ? "" : JSON.stringify(body);
    res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), "Cache-Control": "no-store" });
    res.end(text);
  };
  const handle = async (message: any): Promise<unknown | undefined> => {
    if (!message || typeof message !== "object" || typeof message.method !== "string") return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Not a request." } };
    // A notification has no id and gets no answer.
    if (message.id === undefined || message.id === null) return undefined;
    const result = (value: unknown) => ({ jsonrpc: "2.0", id: message.id, result: value });
    switch (message.method) {
      case "initialize":
        return result({ protocolVersion: typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "lahlah-opc-team", version } });
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) });
      case "tools/call": {
        const name = String(message.params?.name ?? ""), input = message.params?.arguments;
        const outcome: Awaited<ReturnType<SubscriptionJob["call"]>> = await call(name, input && typeof input === "object" && !Array.isArray(input) ? input : {}).catch((e) => ({ text: `The tool failed: ${cut(String((e as Error)?.message ?? e), 300)}`, isError: true }));
        return result({ content: [{ type: "text", text: outcome.text }, ...(outcome.picture ? [{ type: "image", data: outcome.picture.data, mimeType: outcome.picture.mime }] : [])], isError: outcome.isError });
      }
      default:
        return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Unknown method: ${cut(message.method, 80)}` } };
    }
  };
  const server = http.createServer((req, res) => {
    const port = (server.address() as AddressInfo | null)?.port;
    const host = req.headers.host ?? "";
    if (req.headers.origin !== undefined || (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)) return answer(res, 403, { error: "Refused." });
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    if (!sameText(given, token)) return answer(res, 401, { error: "A token is needed." });
    if (new URL(req.url ?? "/", "http://127.0.0.1").pathname !== "/mcp") return answer(res, 404, { error: "Not found." });
    if (req.method === "DELETE") return answer(res, 200, {});
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST, DELETE");
      return answer(res, 405, { error: "Use POST." });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX) {
        answer(res, 413, { error: "Too large." });
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > BODY_MAX) return;
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return answer(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON." } });
      }
      const all = Array.isArray(body) ? body : [body];
      void Promise.all(all.map(handle)).then((answers) => {
        const sent = answers.filter((a) => a !== undefined);
        if (res.destroyed) return;
        if (!sent.length) return answer(res, 202);
        answer(res, 200, Array.isArray(body) ? sent : sent[0]);
      });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

/** Ends the program and everything it started (spec section 15). */
export function stopTree(child: ChildProcess, platform: string = process.platform) {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  const how = stopCommand(pid, platform);
  if ("file" in how) {
    spawn(how.file, how.args, { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
    return;
  }
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-how.group, name);
    } catch {
      try {
        child.kill(name);
      } catch {
        // It has already ended.
      }
    }
  };
  signal("SIGTERM");
  setTimeout(() => {
    try {
      // The group can outlive its leader: signal it even when the program itself has gone.
      process.kill(-how.group, "SIGKILL");
    } catch {
      // Nothing of it is left.
    }
  }, 2000).unref();
}

export interface SubscriptionDeps {
  computer(): Computer;
  /** A folder for the files of a run. They are removed when it ends. */
  tmp(): string;
  appVersion: string;
  /** Tests only: the file to start for each program, or null for one that is not installed. Nothing is searched for then. */
  programs?: Record<string, string | null>;
  /** Development only: what the program wrote, to see why a run went wrong. It never holds the run's token. */
  trace?(kind: SubscriptionKind, out: string, err: string): void;
  /** The time limit of a run, for tests. */
  limitMs?: number;
}

interface Finished { code: number | null; out: string; err: string }

export class SubscriptionRunner {
  status: SubscriptionStates = noSubscriptions();
  private running = new Set<ChildProcess>();

  constructor(private deps: SubscriptionDeps) {}

  private environment(program: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const computer = this.deps.computer();
    const env: NodeJS.ProcessEnv = { ...process.env };
    // A key in the environment would be used in place of the subscription, and billed.
    // The other three are set when the app itself was started from inside Claude Code.
    for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"]) delete env[name];
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    env[pathKey] = pathFor(program, computer);
    // Claude Code gives up on a tool call after 5 minutes by default; a question to the CEO waits 10 (ASK_TIMEOUT).
    env.MCP_TOOL_TIMEOUT = String(11 * 60_000);
    return { ...env, ...extra };
  }

  /** Starts the program without a shell reading its arguments, and gives what it wrote. */
  private start(program: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; input?: string; signal?: AbortSignal; limitMs: number; onLimit?(): void }): Promise<Finished> {
    const computer = this.deps.computer();
    const how = startOf(program, args, computer.platform, computer.env.ComSpec ?? computer.env.COMSPEC ?? "");
    return new Promise<Finished>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = spawn(how.file, how.args, { cwd: options.cwd, env: options.env, windowsHide: true, windowsVerbatimArguments: how.verbatim, detached: computer.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
      } catch (e) {
        return reject(e);
      }
      this.running.add(child);
      let out = "", err = "", settled = false;
      const stop = () => stopTree(child, computer.platform);
      const timer = setTimeout(() => {
        options.onLimit?.();
        stop();
      }, options.limitMs);
      options.signal?.addEventListener("abort", stop, { once: true });
      if (options.signal?.aborted) stop();
      const end = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", stop);
        this.running.delete(child);
        finish();
      };
      child.stdout!.setEncoding("utf8").on("data", (text: string) => {
        if (out.length < OUTPUT_MAX) out += text;
      });
      child.stderr!.setEncoding("utf8").on("data", (text: string) => {
        err = (err + text).slice(-8000);
      });
      child.on("error", (e) => end(() => reject(e)));
      child.on("close", (code) => end(() => resolve({ code, out, err })));
      child.stdin!.on("error", () => {});
      child.stdin!.end(options.input ?? "");
    });
  }

  find(kind: SubscriptionKind): string | null {
    if (this.deps.programs) return this.deps.programs[kind] ?? null;
    return findProgram(SUBSCRIPTIONS[kind].command, this.deps.computer());
  }

  private async checkOne(kind: SubscriptionKind): Promise<SubscriptionStatus> {
    const program = this.find(kind);
    if (!program) return { state: "missing" };
    try {
      const cwd = this.deps.tmp();
      fs.mkdirSync(cwd, { recursive: true });
      const done = await this.start(program, kind === "claude-code" ? ["auth", "status", "--json"] : ["login", "status"], { cwd, env: this.environment(program), limitMs: CHECK_MS });
      return kind === "claude-code" ? claudeStatus(done.out) : codexStatus(`${done.out}\n${done.err}`, done.code);
    } catch {
      // It is there but could not be started: treated as not signed in, and a run says more.
      return { state: "signedOut" };
    }
  }

  /** Asks each program whether it is signed in. Only that, and the plan's name, is kept. */
  async check(): Promise<SubscriptionStates> {
    const [claude, codex] = await Promise.all(SUBSCRIPTION_KINDS.map((kind) => this.checkOne(kind)));
    this.status = { "claude-code": claude, codex };
    return this.status;
  }

  async run(job: SubscriptionJob): Promise<string> {
    const { kind } = job, info = SUBSCRIPTIONS[kind];
    const program = this.find(kind);
    if (!program) {
      this.status = { ...this.status, [kind]: { state: "missing" } };
      throw new RunFailure(notInstalled(kind));
    }
    if (this.status[kind].state !== "ready") {
      const now = await this.checkOne(kind);
      this.status = { ...this.status, [kind]: now };
      if (now.state !== "ready") throw new RunFailure(now.state === "missing" ? notInstalled(kind) : notSignedIn(kind));
    }
    if (job.signal?.aborted) throw new RunFailure(STOPPED);

    fs.mkdirSync(this.deps.tmp(), { recursive: true });
    const folder = fs.mkdtempSync(path.join(this.deps.tmp(), "run-"));
    const work = path.join(folder, "work");
    fs.mkdirSync(work);
    if (process.platform !== "win32") fs.chmodSync(folder, 0o700);
    // With full access it starts in the owner's home folder, so a file it makes is kept; without, in an empty folder that is removed.
    const place = job.fullAccess ? os.homedir() : work;
    let endpoint: TeamEndpoint | null = null;
    let late = false;
    try {
      endpoint = await openTeamEndpoint(job.tools, job.call, this.deps.appVersion);
      let args: string[], input: string;
      const extra: Record<string, string> = { DISABLE_AUTOUPDATER: "1" };
      if (kind === "claude-code") {
        const systemFile = path.join(folder, "system.txt"), mcpFile = path.join(folder, "mcp.json");
        fs.writeFileSync(systemFile, job.system, { mode: 0o600 });
        fs.writeFileSync(mcpFile, claudeMcpConfig(endpoint.url, endpoint.token), { mode: 0o600 });
        args = claudeArgs({ systemFile, mcpFile, model: job.model, effort: job.effort, fullAccess: job.fullAccess });
        input = job.input;
        // Claude Code before 2.1.221 starts its first turn without waiting for the team's tools, and the agent then has none.
        extra.MCP_CONNECTION_NONBLOCKING = "0";
        extra.MCP_TOOL_TIMEOUT = String(TOOL_SECONDS * 1000);
        // One part of a file (spec section 57) is at most 20,000 characters: Chinese can take more tokens than the usual limit.
        extra.MAX_MCP_OUTPUT_TOKENS = "50000";
      } else {
        args = codexArgs({ url: endpoint.url, folder: place, model: job.model, fullAccess: job.fullAccess });
        input = codexInput(job.system, job.input);
        extra[TOKEN_ENV] = endpoint.token;
      }
      const done = await this.start(program, args, {
        cwd: place, env: this.environment(program, extra), input, signal: job.signal, limitMs: this.deps.limitMs ?? TIME_LIMIT_MINUTES * 60_000,
        onLimit: () => {
          late = true;
        },
      });
      if (job.usage) countUsage(kind, done.out.split("\n"), job.usage);
      this.deps.trace?.(kind, done.out.split(endpoint.token).join("[token removed]"), done.err.split(endpoint.token).join("[token removed]"));
      if (job.signal?.aborted) throw new RunFailure(STOPPED);
      if (late) throw new RunFailure(tookTooLong(job.name));
      const lines = done.out.split("\n");
      const result = kind === "claude-code" ? readClaude(lines) : readCodex(lines);
      if (result.answer && !result.error) return result.answer;
      const said = [result.error, done.err].filter(Boolean).join("\n").split(endpoint.token).join("[token removed]");
      if (meansSignedOut(said)) {
        this.status = { ...this.status, [kind]: { state: "signedOut" } };
        throw new RunFailure(notSignedIn(kind));
      }
      const reason = (result.error || said.trim().split("\n").filter((line) => line.trim()).pop() || (done.code === 0 ? "it gave no answer" : `exit code ${done.code}`)).trim();
      throw new RunFailure(`${info.app} could not finish this task: ${cut(reason, 400)}`);
    } catch (e) {
      if (e instanceof RunFailure) throw e;
      if (e instanceof ArgumentError) throw new RunFailure(e.message);
      if ((e as NodeJS.ErrnoException)?.code === "ENOENT") throw new RunFailure(notInstalled(kind));
      throw new RunFailure(`${info.app} could not be started: ${cut(String((e as Error)?.message ?? e), 300)}`);
    } finally {
      await endpoint?.close().catch(() => {});
      try {
        // Windows can hold a folder for a moment after the program in it has ended.
        fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // It is in the temporary folder, and holds nothing once the address is closed.
      }
    }
  }

  /** The app is closing: no program is left running. */
  close() {
    const { platform } = this.deps.computer();
    for (const child of this.running) stopTree(child, platform);
  }
}

/** This computer, for the search. */
export const thisComputer = (home: string, env: NodeJS.ProcessEnv = process.env): Computer => ({
  platform: process.platform,
  env,
  home,
  exists: (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  },
  list: (folder) => {
    try {
      return fs.readdirSync(folder);
    } catch {
      return [];
    }
  },
});

export { MCP_NAME };
