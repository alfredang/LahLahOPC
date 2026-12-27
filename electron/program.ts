// An MCP server that is a program on this computer: started without a shell, spoken to over its input and
// output, one JSON message per line. It starts when an agent first uses it and stops after 10 idle minutes.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MCP_PROTOCOL, McpBase, McpError, type McpTool } from "../shared/workforce/mcp";
import { cut } from "../shared/workforce/types";

const IDLE = 10 * 60_000;
/** The first start may download the program. */
const START_TIMEOUT = 5 * 60_000;
const CALL_TIMEOUT = 10 * 60_000;
const MAX_LINE = 50_000_000;
const isWindows = process.platform === "win32";

/** Where programs are looked for: PATH, then the usual places, because an app opened from the Finder gets a short PATH. */
export function searchPath(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const given = Object.entries(env).find(([k]) => k.toLowerCase() === "path")?.[1] ?? "";
  const nvm = path.join(home, ".nvm", "versions", "node");
  let nodes: string[] = [];
  try {
    nodes = fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((v) => path.join(nvm, v, "bin"));
  } catch {
    // No nvm here.
  }
  const usual = isWindows
    ? [env.ProgramFiles && path.join(env.ProgramFiles, "nodejs"), env.NVM_SYMLINK, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"), path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin")]
    : ["/opt/homebrew/bin", "/usr/local/bin", path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin"), path.join(home, ".volta", "bin"), ...nodes, "/usr/bin", "/bin"];
  return [...new Set([...given.split(path.delimiter), ...usual].filter((d): d is string => !!d && path.isAbsolute(d)))];
}

/** The file to start for a command's first word, and what goes before its arguments. */
export function findProgram(name: string, dirs: string[]): { file: string; before: string[] } {
  const isFile = (f: string) => {
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return fs.statSync(f).isFile();
    } catch {
      return false;
    }
  };
  const places = path.basename(name) === name ? dirs.map((d) => path.join(d, name)) : path.isAbsolute(name) ? [name] : [];
  for (const place of places) {
    if (!isWindows && isFile(place)) return { file: place, before: [] };
    if (isWindows) {
      for (const file of [place, `${place}.exe`, `${place}.com`]) if (/\.(exe|com)$/i.test(file) && isFile(file)) return { file, before: [] };
      // npx and npm are scripts for the Windows shell; Node runs what is behind them directly.
      const node = path.join(path.dirname(place), "node.exe"), script = path.join(path.dirname(place), "node_modules", "npm", "bin", `${path.basename(name, ".cmd")}-cli.js`);
      if (/^np[mx](\.cmd)?$/i.test(path.basename(name)) && isFile(node) && fs.existsSync(script)) return { file: node, before: [script] };
    }
  }
  if (/^(npx|npm|node)$/.test(name)) throw new McpError("This needs Node.js, which was not found on this computer. Install it from nodejs.org, then press Test again.");
  if (/^uvx?$/.test(name)) throw new McpError("This needs uv, which was not found on this computer. Install it from docs.astral.sh/uv, then press Test again.");
  throw new McpError(`The program "${cut(name, 200)}" was not found on this computer. Check its name, or give its full path.`);
}

/** The app's own environment without its settings and without anything that looks like a key. */
export const cleanEnv = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ELECTRON_|NODE_OPTIONS$|LAHLAH_)|KEY|TOKEN|SECRET|PASSW|^path$/i.test(k)));

interface Waiting { resolve(result: any): void; reject(e: Error): void; timer: NodeJS.Timeout }

export class ProgramClient extends McpBase {
  protected maxTools = 1000;
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private waiting = new Map<number, Waiting>();
  private nextId = 1;
  private idle: NodeJS.Timeout | null = null;
  private known: McpTool[] | null = null;

  constructor(private name: string, private command: { env: Record<string, string>; argv: string[] }, private appVersion: string, private idleMs = IDLE) {
    super();
  }

  get running() {
    return this.child !== null;
  }

  connect(): Promise<void> {
    return (this.ready ??= this.launch().catch((e) => {
      this.stop();
      throw e;
    }));
  }

  private async launch() {
    const dirs = searchPath();
    const [first = "", ...args] = this.command.argv;
    const { file, before } = findProgram(first, dirs);
    // A group of its own, so that stopping it also stops what it started (npx and uv start the real program).
    const child = spawn(file, [...before, ...args], {
      cwd: os.homedir(), env: { ...cleanEnv(process.env), PATH: dirs.join(path.delimiter), ...this.command.env }, stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true, detached: !isWindows,
    });
    this.child = child;
    let buffer = "", errors = "";
    const ended = () => {
      if (this.child !== child) return;
      const last = errors.trim().split(/\r?\n/).at(-1) ?? "";
      this.stop(`${this.name} stopped.${last ? ` It said: ${cut(last, 300)}` : ""}`);
    };
    child.on("error", ended);
    child.on("close", ended);
    child.stdin!.on("error", () => {});
    child.stderr!.setEncoding("utf8").on("data", (t: string) => (errors = (errors + t).slice(-2000)));
    child.stdout!.setEncoding("utf8").on("data", (t: string) => {
      buffer += t;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) this.take(line);
      if (buffer.length > MAX_LINE) this.stop(`${this.name} sent more than this app can read.`);
    });
    const hello = await this.ask("initialize", { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: "LahLah OPC", version: this.appVersion } }, START_TIMEOUT);
    if (typeof hello?.protocolVersion !== "string") throw new McpError(`${this.name} started, but it is not an MCP server.`);
    this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  private send(message: unknown) {
    this.child?.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  private take(line: string) {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return; // Programs print other things too.
    }
    if (typeof m?.method === "string") {
      // The program asks this app something. Only a ping gets a yes.
      if (m.id !== undefined) this.send({ jsonrpc: "2.0", id: m.id, ...(m.method === "ping" ? { result: {} } : { error: { code: -32601, message: "Method not found" } }) });
      return;
    }
    const one = this.waiting.get(m?.id);
    if (!one) return;
    this.settle(m.id);
    if (m.error) one.reject(new McpError(cut(String(m.error.message ?? "The program reported an error."), 500)));
    else one.resolve(m.result);
  }

  private settle(id: number) {
    clearTimeout(this.waiting.get(id)?.timer);
    this.waiting.delete(id);
    if (this.idle) clearTimeout(this.idle);
    this.idle = this.waiting.size ? null : setTimeout(() => this.stop(), this.idleMs);
  }

  private ask(method: string, params: unknown, timeout: number): Promise<any> {
    if (this.idle) clearTimeout(this.idle);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settle(id);
        reject(new McpError(`${this.name} did not answer within ${timeout / 60_000} minutes.`));
      }, timeout);
      this.waiting.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  protected async request(method: string, params: unknown) {
    await this.connect();
    return this.ask(method, params, CALL_TIMEOUT);
  }

  /** The tools as last read, so that a run which does not use the program does not start it. */
  async listTools(fresh = false): Promise<McpTool[]> {
    return !fresh && this.known ? this.known : (this.known = await super.listTools());
  }

  /** Ends the program and everything it started. The next use starts it again. */
  stop(why = `${this.name} was stopped.`) {
    const child = this.child;
    this.child = this.ready = null;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new McpError(why));
    }
    this.waiting.clear();
    if (!child?.pid) return;
    child.stdin?.end();
    if (isWindows) return void spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {
        // Gone already.
      }
    };
    kill("SIGTERM");
    setTimeout(() => kill("SIGKILL"), 3000).unref();
  }
}
