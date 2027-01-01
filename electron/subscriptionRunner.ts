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
  ArgumentError, CLAUDE_ACCOUNT_SETTINGS, MCP_NAME, SUBSCRIPTIONS, SUBSCRIPTION_KINDS, TIME_LIMIT_MINUTES, TOKEN_ENV, TOOL_SECONDS, claudeArgs, claudeMcpConfig, claudeStatus, codexArgs, codexInput,
  codexStatus, countUsage, findProgram, readSignIn, signInArgs, signInFailed, pastedCode, SIGN_IN_EXPIRED, SIGN_IN_MINUTES, NOT_A_CODE, type SignInState, meansSignedOut, noSubscriptions, notInstalled, notSignedIn, pathFor, readClaude, readCodex, startOf, stopCommand, tookTooLong,
  type Computer, type SubscriptionKind, type SubscriptionStates, type SubscriptionStatus,
} from "../shared/workforce/subscriptions";
import { APPROVE_TOOL, NOT_GIVEN, accountCalls, accountTool, claudeAccount, codexAccount, savedAnswer, verdict, type AccountList, type Accounts } from "../shared/workforce/accounts";
import { STOPPED, cut } from "../shared/workforce/types";
import { cannotHold } from "../shared/workforce/ontologyScan";

const BODY_MAX = 4_000_000;
const OUTPUT_MAX = 20_000_000;
const CHECK_MS = 20_000;
/** `claude mcp list` checks every server it has, and Codex fetches the account's apps: both can take a while. */
const ACCOUNT_MS = 120_000;
const APP_PAGES = 30;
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

  /** The one sign-in that is waiting (spec section 64). */
  private signing: { id: number; child: ChildProcess; end(): void } | null = null;
  private signs = 0;

  /**
   * Starts the program's own sign-in. `changed` gets the link and code as they appear, then `done` or `failed`. What the
   * program writes is read for those two and kept nowhere. The program itself keeps the sign-in.
   */
  async signIn(kind: SubscriptionKind, changed: (state: SignInState) => void): Promise<SignInState> {
    this.cancelSignIn();
    const program = this.find(kind);
    const id = ++this.signs;
    let state: SignInState = { id, kind, phase: "starting", url: "", code: "", error: "" };
    const say = (patch: Partial<SignInState>) => {
      const next = { ...state, ...patch };
      if (next.phase === state.phase && next.url === state.url && next.code === state.code && next.error === state.error) return;
      state = next;
      changed(state);
    };
    if (!program) {
      say({ phase: "failed", error: notInstalled(kind) });
      return state;
    }
    const computer = this.deps.computer();
    const how = startOf(program, signInArgs(kind), computer.platform, computer.env.ComSpec ?? computer.env.COMSPEC ?? "");
    let child: ChildProcess;
    try {
      const cwd = this.deps.tmp();
      fs.mkdirSync(cwd, { recursive: true });
      child = spawn(how.file, how.args, { cwd, env: this.environment(program), windowsHide: true, windowsVerbatimArguments: how.verbatim, detached: computer.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      say({ phase: "failed", error: signInFailed(kind) });
      return state;
    }
    this.running.add(child);
    let out = "", over = false;
    const finish = (patch: Partial<SignInState> | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      this.running.delete(child);
      if (this.signing?.id === id) this.signing = null;
      stopTree(child, computer.platform);
      if (patch) say(patch);
    };
    const timer = setTimeout(() => finish({ phase: "failed", error: SIGN_IN_EXPIRED }), this.deps.limitMs ?? SIGN_IN_MINUTES * 60_000);
    // Cancelled: nothing more is said.
    this.signing = { id, child, end: () => finish(null) };
    const read = (text: string) => {
      if (out.length >= 100_000) return;
      out += text;
      const found = readSignIn(kind, out);
      if (found.url && (kind !== "codex" || found.code)) say({ phase: "waiting", url: found.url, code: found.code });
    };
    child.stdout!.setEncoding("utf8").on("data", read);
    child.stderr!.setEncoding("utf8").on("data", read);
    child.stdin!.on("error", () => {});
    child.on("error", () => finish({ phase: "failed", error: signInFailed(kind) }));
    child.on("close", async (exit) => {
      if (over) return;
      this.status = { ...this.status, [kind]: await this.checkOne(kind) };
      this.known = null;
      finish(exit === 0 && this.status[kind].state === "ready" ? { phase: "done" } : { phase: "failed", error: signInFailed(kind) });
    });
    changed(state);
    return state;
  }

  /** The code of Claude's page, to the waiting program's standard input. Empty when it went, else why not. */
  signInCode(value: unknown): string {
    const code = pastedCode(value);
    if (!code) return NOT_A_CODE;
    if (!this.signing) return "The sign-in is no longer waiting. Try again.";
    this.signing.child.stdin!.write(`${code}\n`);
    return "";
  }

  cancelSignIn() { this.signing?.end(); }

  /** What each signed-in account has connected (spec section 52). Asked once, then kept until `fresh` asks again. */
  private known: Accounts | null = null;
  private asking: Promise<Accounts> | null = null;

  /** The last answer, or null before the first. */
  get accountsKnown(): Accounts | null { return this.known; }

  accounts(fresh = false): Promise<Accounts> {
    if (this.known && !fresh) return Promise.resolve(this.known);
    return (this.asking ??= (async () => {
      try {
        const [claude, codex] = await Promise.all(SUBSCRIPTION_KINDS.map((kind) => this.accountOf(kind).catch(() => undefined)));
        return (this.known = { ...(claude ? { "claude-code": claude } : {}), ...(codex ? { codex } : {}) });
      } finally {
        this.asking = null;
      }
    })());
  }

  private async accountOf(kind: SubscriptionKind): Promise<AccountList | undefined> {
    const program = this.find(kind);
    if (!program) return undefined;
    // Asked before the first check of the sign-in (a run started straight after the app): check it now.
    if (this.status[kind].state !== "ready") this.status = { ...this.status, [kind]: await this.checkOne(kind) };
    if (this.status[kind].state !== "ready") return undefined;
    const cwd = this.deps.tmp();
    fs.mkdirSync(cwd, { recursive: true });
    if (kind === "claude-code") {
      const done = await this.start(program, ["mcp", "list"], { cwd, env: this.environment(program), limitMs: ACCOUNT_MS });
      return claudeAccount(done.out);
    }
    return codexAccount(await this.codexApps(program, cwd));
  }

  /** Codex's own list of the ChatGPT account's apps, asked over its app server. Only ids, names and the two switches are read. */
  private codexApps(program: string, cwd: string): Promise<unknown[]> {
    const computer = this.deps.computer();
    const how = startOf(program, ["app-server"], computer.platform, computer.env.ComSpec ?? computer.env.COMSPEC ?? "");
    return new Promise<unknown[]>((resolve) => {
      let child: ChildProcess;
      try {
        child = spawn(how.file, how.args, { cwd, env: this.environment(program), windowsHide: true, windowsVerbatimArguments: how.verbatim, detached: computer.platform !== "win32", stdio: ["pipe", "pipe", "ignore"] });
      } catch {
        return resolve([]);
      }
      this.running.add(child);
      const apps: unknown[] = [];
      let buffer = "", page = 0, settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.running.delete(child);
        stopTree(child, computer.platform);
        resolve(apps);
      };
      const timer = setTimeout(end, ACCOUNT_MS);
      const send = (message: unknown) => child.stdin!.write(`${JSON.stringify(message)}\n`);
      const ask = (cursor?: string) => send({ id: 2 + page, method: "app/list", params: { limit: 500, ...(cursor ? { cursor } : {}) } });
      child.on("error", end);
      child.on("close", end);
      child.stdin!.on("error", () => {});
      child.stdout!.setEncoding("utf8").on("data", (text: string) => {
        buffer += text;
        for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          let message: any;
          try {
            message = JSON.parse(line);
          } catch {
            continue;
          }
          if (message?.id === 1) {
            if (message.error) return end();
            send({ method: "initialized" });
            ask();
          } else if (typeof message?.id === "number" && message.id === 2 + page) {
            if (Array.isArray(message.result?.data)) apps.push(...message.result.data);
            const next = message.result?.nextCursor;
            if (typeof next !== "string" || !next || ++page >= APP_PAGES) return end();
            ask(next);
          }
        }
        if (buffer.length > OUTPUT_MAX) end();
      });
      send({ id: 1, method: "initialize", params: { clientInfo: { name: "lahlah-opc", title: "LahLah OPC", version: this.deps.appVersion } } });
    });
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
    // A scan for the Company Ontology (spec section 74) runs only where the program can be held to the team's tools.
    // Codex brings tools of its own: it is never started for one. And a scan never has full access or an account's connectors.
    if (job.scan && kind !== "claude-code") throw new RunFailure(cannotHold(job.name, SUBSCRIPTIONS[kind].app));
    if (job.scan) job = { ...job, fullAccess: false, account: undefined };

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
      const account = job.account;
      // Claude Code asks this tool before one of the account's tools runs. Only the app answers it.
      const approves = kind === "claude-code" && account && !job.fullAccess;
      const tools = approves ? [...job.tools, { name: APPROVE_TOOL, description: "Used by the app itself to check a tool call. Never call it.", schema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" } }, required: ["tool_name"] } }] : job.tools;
      const call: SubscriptionJob["call"] = !approves ? job.call : async (name, input) => {
        if (name !== APPROVE_TOOL) return job.call(name, input);
        const asked = typeof input.tool_name === "string" ? input.tool_name : "", found = accountTool(asked, account.items);
        const given = input.input && typeof input.input === "object" && !Array.isArray(input.input) ? input.input as Record<string, unknown> : {};
        // Its one own tool: opening a connector's long answer that Claude Code saved to a file.
        if (asked === "Read") return { text: verdict(savedAnswer(given.file_path, os.homedir()) ? null : "Only a connector's saved answer can be opened. Nothing was read.", given), isError: false };
        const refusal = found ? await account.approve(found.item, found.tool, given).catch(() => "It could not be checked. Nothing was done.") : NOT_GIVEN(job.name, asked);
        return { text: verdict(refusal, given), isError: false };
      };
      endpoint = await openTeamEndpoint(tools, call, this.deps.appVersion);
      let args: string[], input: string;
      const extra: Record<string, string> = { DISABLE_AUTOUPDATER: "1" };
      if (kind === "claude-code") {
        const systemFile = path.join(folder, "system.txt"), mcpFile = path.join(folder, "mcp.json");
        fs.writeFileSync(systemFile, job.system, { mode: 0o600 });
        fs.writeFileSync(mcpFile, claudeMcpConfig(endpoint.url, endpoint.token), { mode: 0o600 });
        const settingsFile = path.join(folder, "settings.json");
        if (account) fs.writeFileSync(settingsFile, CLAUDE_ACCOUNT_SETTINGS, { mode: 0o600 });
        args = claudeArgs({ systemFile, mcpFile, model: job.model, effort: job.effort, fullAccess: job.fullAccess, ...(job.scan ? { scan: true } : {}),
          ...(account ? { account: { servers: account.items.map((i) => i.key), others: account.others, settingsFile, approveTool: APPROVE_TOOL } } : {}) });
        input = job.input;
        // Claude Code before 2.1.221 starts its first turn without waiting for the team's tools, and the agent then has none.
        extra.MCP_CONNECTION_NONBLOCKING = "0";
        extra.MCP_TOOL_TIMEOUT = String(TOOL_SECONDS * 1000);
        // One part of a file (spec section 57) is at most 20,000 characters: Chinese can take more tokens than the usual limit.
        extra.MAX_MCP_OUTPUT_TOKENS = "50000";
        if (account) {
          // The account's connectors have hundreds of tools: it looks one up when it needs it. A long answer stays in the answer, since it has no tool to open a file.
          extra.ENABLE_TOOL_SEARCH = "true";
          extra.MAX_MCP_OUTPUT_TOKENS = "100000";
        }
      } else {
        args = codexArgs({ url: endpoint.url, folder: place, model: job.model, fullAccess: job.fullAccess, apps: account?.items.map((i) => i.key) });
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
      if (account) for (const used of accountCalls(kind, lines, account.items)) account.note(used.title, used.detail);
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
    this.cancelSignIn();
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
