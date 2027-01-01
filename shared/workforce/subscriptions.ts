// What an agent runs on (spec section 15): an API key, or the owner's Claude or ChatGPT subscription through the
// Claude Code or Codex program on this computer.
//
// Everything here is a pure function, so the Windows shapes can be tested on any computer: where the program is
// looked for, the arguments it gets, how a `.cmd` file is started, and how its output is read. Starting the program
// is in electron/subscriptionRunner.ts.
import { providerInfo } from "./providers";
import { modelName, type ProviderId } from "./types";

export type SubscriptionKind = "claude-code" | "codex";
export type RunnerKind = "api" | SubscriptionKind;
export const SUBSCRIPTION_KINDS: SubscriptionKind[] = ["claude-code", "codex"];

export interface SubscriptionInfo {
  kind: SubscriptionKind;
  /** What the owner pays for. */
  title: string;
  /** The program that is started. */
  app: string;
  command: string;
  /** The provider whose model ids the program understands. */
  provider: ProviderId;
  signIn: string;
  /** The line that installs it, for the settings page. */
  install: { windows: string; mac: string };
  page: string;
}

export const SUBSCRIPTIONS: Record<SubscriptionKind, SubscriptionInfo> = {
  "claude-code": {
    kind: "claude-code", title: "Claude subscription", app: "Claude Code", command: "claude", provider: "anthropic", signIn: "claude auth login",
    install: { windows: "irm https://claude.ai/install.ps1 | iex", mac: "curl -fsSL https://claude.ai/install.sh | bash" },
    page: "https://claude.com/product/claude-code",
  },
  codex: {
    kind: "codex", title: "OpenAI subscription", app: "Codex", command: "codex", provider: "openai", signIn: "codex login",
    install: { windows: "npm install -g @openai/codex", mac: "npm install -g @openai/codex" },
    page: "https://developers.openai.com/codex/cli",
  },
};

/** Any value that is not a subscription counts as an API key. The team file keeps the value as it was. */
export const runnerOf = (value: unknown): RunnerKind => (value === "claude-code" || value === "codex" ? value : "api");
export const subscriptionOf = (value: unknown): SubscriptionInfo | null => {
  const kind = runnerOf(value);
  return kind === "api" ? null : SUBSCRIPTIONS[kind];
};

/** The model id the program is started with: only one of the subscription's own provider. Empty means its default. */
export function subscriptionModel(kind: SubscriptionKind, model: { provider: string; model: string }): string {
  return model.provider === SUBSCRIPTIONS[kind].provider ? model.model.trim() : "";
}

/** What a card or a row says the agent runs on: "Claude · Claude Haiku 5.5", "Claude subscription · Claude Haiku 5.5", "OpenAI subscription". */
export function runsOn(m: { runner?: string; model: { provider: string; model: string }; a2a?: { url: string } }): string {
  if (m.a2a?.url) return "Outside agent (A2A)";
  const sub = subscriptionOf(m.runner);
  if (sub) {
    const id = subscriptionModel(sub.kind, m.model);
    return id ? `${sub.title} · ${modelName(m.model.provider, id)}` : sub.title;
  }
  return `${providerInfo(m.model.provider)?.label ?? m.model.provider} · ${m.model.model ? modelName(m.model.provider, m.model.model) : "no model chosen"}`;
}

/** What the settings page shows for one subscription. Nothing of the sign-in itself is kept: only whether there is one, and the plan's name. */
export interface SubscriptionStatus { state: "missing" | "signedOut" | "ready"; /** "Max", "Pro"… when the program says it. */ plan?: string; /** Signed in, but with an API key and not a subscription. */ note?: string }
export type SubscriptionStates = Record<SubscriptionKind, SubscriptionStatus>;
export const noSubscriptions = (): SubscriptionStates => ({ "claude-code": { state: "missing" }, codex: { state: "missing" } });
/** What a row of AI Providers says at its right (spec section 15). */
export function statusText(kind: SubscriptionKind, status: SubscriptionStatus | undefined): string {
  if (!status || status.state === "missing") return "Not installed";
  if (status.state === "signedOut") return "Not signed in";
  if (status.plan) return `Signed in, ${status.plan} plan`;
  if (status.note) return kind === "claude-code" ? "Signed in, without a subscription" : "Signed in with an API key, not a subscription";
  return kind === "codex" ? "Signed in with ChatGPT" : "Signed in";
}

export const notInstalled = (kind: SubscriptionKind) => `${SUBSCRIPTIONS[kind].app} is not installed on this computer. Install it, then press Check again in AI Providers.`;
export const notSignedIn = (kind: SubscriptionKind) => `${SUBSCRIPTIONS[kind].app} is not signed in. In a terminal, run: ${SUBSCRIPTIONS[kind].signIn}`;
export const TIME_LIMIT_MINUTES = 30;
export const tookTooLong = (name: string) => `${name} did not finish within ${TIME_LIMIT_MINUTES} minutes.`;
/** Why a subscription cannot be picked for an agent on this computer. Empty when it can. */
export const notReady = (kind: SubscriptionKind, status: SubscriptionStatus | undefined): string =>
  !status || status.state === "missing" ? notInstalled(kind) : status.state === "signedOut" ? notSignedIn(kind) : "";

// ---------------------------------------------------------------------------------------------------------------
// Signing in from the app (spec section 64): the program's own sign-in, of which only the link and the code are read.

export const signInArgs = (kind: SubscriptionKind): string[] => (kind === "claude-code" ? ["auth", "login"] : ["login", "--device-auth"]);

/** Where each program's sign-in page may be. Any other link is not opened. */
const SIGN_IN_HOSTS: Record<SubscriptionKind, string[]> = {
  "claude-code": ["claude.ai", "claude.com", "platform.claude.com", "console.anthropic.com"],
  codex: ["auth.openai.com"],
};
export const SIGN_IN_MINUTES = 15;

/** The link and, for Codex, the one-time code in what the program has written so far. Empty until they are there. */
export function readSignIn(kind: SubscriptionKind, output: string): { url: string; code: string } {
  // eslint-disable-next-line no-control-regex
  const text = output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
  let url = "";
  // Only a whole line's link: a link still being written has nothing after it yet.
  for (const found of text.match(/https:\/\/[^\s"'<>]+(?=\s)/g) ?? []) {
    try {
      const at = new URL(found);
      if (SIGN_IN_HOSTS[kind].includes(at.hostname) && !at.username && !at.port) { url = found; break; }
    } catch {
      // Not an address.
    }
  }
  const after = kind === "codex" ? text.slice(Math.max(0, text.search(/one-time code/i))) : "";
  const code = /one-time code/i.test(after) ? /^[ \t]*([A-Z0-9]{4,8}-[A-Z0-9]{4,8})[ \t]*\r?$/m.exec(after)?.[1] ?? "" : "";
  return { url, code };
}

/** The code pasted from Claude's page, as it goes to the program, or null when it is not one. */
export function pastedCode(value: unknown): string | null {
  const code = typeof value === "string" ? value.trim() : "";
  return code && code.length <= 2000 && !/\s/.test(code) ? code : null;
}
export const NOT_A_CODE = "That does not look like the code. Copy it again from the page.";
export const signInFailed = (kind: SubscriptionKind) => `The sign-in did not finish. Try again, or run ${SUBSCRIPTIONS[kind].signIn} in a terminal.`;
export const SIGN_IN_EXPIRED = "The code has expired. Try again.";

/** What the sign-in window shows. `id` tells one try from the next. */
export interface SignInState { id: number; kind: SubscriptionKind; phase: "starting" | "waiting" | "done" | "failed"; url: string; code: string; error: string }

// ---------------------------------------------------------------------------------------------------------------
// Finding the program

/** What the search needs to know about the computer. `exists` is true for a file that is there. */
export interface Computer {
  platform: string;
  env: Record<string, string | undefined>;
  home: string;
  exists(file: string): boolean;
  /** The names in a folder, for the folders that have one subfolder per version. Empty when it is not there. */
  list?(folder: string): string[];
}

const isWindows = (platform: string) => platform === "win32";
const sep = (platform: string) => (isWindows(platform) ? "\\" : "/");
/** Joins with the platform's separator, without doubling it. */
const join = (platform: string, ...parts: string[]) => parts.filter(Boolean).map((p, i) => (i ? p.replace(/^[\\/]+/, "") : p).replace(/[\\/]+$/, "")).join(sep(platform));
/** Windows reads its variables without regard to case: Path, PATH, path. */
const env = (c: Computer, name: string) => {
  if (!isWindows(c.platform)) return c.env[name] ?? "";
  const key = Object.keys(c.env).find((k) => k.toUpperCase() === name.toUpperCase() && c.env[k]);
  return (key && c.env[key]) || "";
};

/** The folders the program is looked for in, in order: PATH first, then where the usual installers put it. */
export function searchFolders(c: Computer): string[] {
  const win = isWindows(c.platform);
  const onPath = env(c, "PATH").split(win ? ";" : ":").map((p) => p.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  const j = (...parts: string[]) => join(c.platform, ...parts);
  const usual: string[] = [];
  if (win) {
    const appData = env(c, "APPDATA") || j(c.home, "AppData", "Roaming");
    const local = env(c, "LOCALAPPDATA") || j(c.home, "AppData", "Local");
    usual.push(
      j(c.home, ".local", "bin"), // the native installer of Claude Code
      j(appData, "npm"), // npm install -g
      j(local, "Microsoft", "WinGet", "Links"),
      j(local, "pnpm"), j(local, "Volta", "bin"), j(c.home, ".bun", "bin"), j(c.home, "scoop", "shims"),
      env(c, "NVM_SYMLINK"), env(c, "ProgramFiles") && j(env(c, "ProgramFiles"), "nodejs"),
    );
  } else {
    usual.push(j(c.home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", j(c.home, ".npm-global", "bin"), j(c.home, ".bun", "bin"), j(c.home, ".volta", "bin"));
    const nvm = j(c.home, ".nvm", "versions", "node");
    for (const version of [...(c.list?.(nvm) ?? [])].sort().reverse()) usual.push(j(nvm, version, "bin"));
  }
  const seen = new Set<string>();
  return [...onPath, ...usual].filter((folder) => {
    const key = win ? folder.toLowerCase() : folder;
    if (!folder || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The endings a program can have. On Windows a `.exe` is preferred to the `.cmd` file npm writes, whatever PATHEXT's order. */
function endings(c: Computer): string[] {
  if (!isWindows(c.platform)) return [""];
  const listed = (env(c, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.trim().toLowerCase());
  return [".exe", ".com", ".cmd", ".bat"].filter((e) => listed.includes(e));
}

/** The whole path of the program, or null when it is in none of the folders. */
export function findProgram(command: string, c: Computer): string | null {
  for (const folder of searchFolders(c)) {
    for (const ending of endings(c)) {
      const file = join(c.platform, folder, command + ending);
      if (c.exists(file)) return file;
    }
  }
  return null;
}

/** PATH for the program: its own folder and the usual ones first, so a script that starts with `node` finds it in an app started from the Dock. */
export function pathFor(program: string, c: Computer): string {
  const win = isWindows(c.platform);
  const folder = program.slice(0, Math.max(program.lastIndexOf("/"), program.lastIndexOf("\\")));
  const all = [folder, ...searchFolders(c)].filter(Boolean);
  return [...new Set(all)].join(win ? ";" : ":");
}

// ---------------------------------------------------------------------------------------------------------------
// The arguments. Nothing long or secret is among them: the system prompt, the task and the token go through
// standard input, a file or the environment.

export const MCP_NAME = "team";
export const TOKEN_ENV = "LAHLAH_TEAM_TOKEN";
/** A tool can wait ten minutes for the owner's yes, and a hand-off runs a whole other agent. */
export const TOOL_SECONDS = TIME_LIMIT_MINUTES * 60;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,199}$/;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export class ArgumentError extends Error {}

function checkedModel(model: string): string {
  if (model && !MODEL_ID.test(model)) throw new ArgumentError(`The model id "${model.slice(0, 60)}" has a character that cannot be used with a subscription. Choose a model in the member editor.`);
  return model;
}

/** What a run needs to use connectors of the owner's Claude account (spec section 52): the servers given to this agent, and every other one to leave out. */
export interface ClaudeAccountArgs { servers: string[]; others: string[]; settingsFile: string; approveTool: string }

/**
 * `claude` reads the task from standard input and writes one JSON line per event. Its own tools are off; only the team's tools are allowed.
 * With connectors of the owner's Claude account it reads the owner's settings (the account's connectors come with them), with hooks
 * switched off by `settingsFile`. It looks a tool up when it needs one, every server the agent was not given is left out, and a tool
 * it was not told it may use is put to the app's `approveTool` first.
 */
export function claudeArgs(o: { systemFile: string; mcpFile: string; model: string; effort: string; fullAccess?: boolean; account?: ClaudeAccountArgs; /** A scan for the Company Ontology (spec section 74). */ scan?: boolean }): string[] {
  const model = checkedModel(o.model);
  // A scan is held to the team's tool server: no tools of its own, no connector of the account, never full access.
  if (o.scan) {
    return [
      "-p", "--verbose", "--output-format", "stream-json", "--no-session-persistence",
      "--system-prompt-file", o.systemFile,
      "--mcp-config", o.mcpFile, "--strict-mcp-config", "--setting-sources", "",
      "--permission-mode", "default", "--tools", "", "--allowedTools", `mcp__${MCP_NAME}`,
      "--disable-slash-commands",
      ...(model ? ["--model", model] : []),
      ...(model && EFFORTS.includes(o.effort) ? ["--effort", o.effort] : []),
    ];
  }
  const a = o.account;
  if (a && [...a.servers, ...a.others].some((s) => !SERVER_KEY.test(s))) throw new ArgumentError("A connector of the Claude account has a name that cannot be used. Rename it in Claude.");
  const left = a ? a.others.filter((s) => !a.servers.includes(s) && s !== MCP_NAME) : [];
  const tools = a
    // Read is for one thing: a connector's long answer, which Claude Code saves to a file. The app's check lets it open nothing else.
    ? ["--tools", "ToolSearch,Read", "--allowedTools", `mcp__${MCP_NAME}`, "ToolSearch", "--permission-mode", "default", "--permission-prompt-tool", `mcp__${MCP_NAME}__${a.approveTool}`]
    : ["--tools", "", "--allowedTools", `mcp__${MCP_NAME}`, "--permission-mode", "dontAsk"];
  return [
    "-p", "--verbose", "--output-format", "stream-json", "--no-session-persistence",
    "--system-prompt-file", o.systemFile,
    "--mcp-config", o.mcpFile, ...(a ? ["--setting-sources", "user", "--settings", a.settingsFile] : ["--strict-mcp-config", "--setting-sources", ""]),
    // With full access (a device setting, off unless the owner switches it on) it keeps its own tools and is not asked.
    ...(o.fullAccess ? ["--permission-mode", "bypassPermissions"] : tools),
    ...(left.length ? ["--disallowedTools", ...left.map((s) => `mcp__${s}`)] : []),
    "--disable-slash-commands",
    ...(model ? ["--model", model] : []),
    ...(model && EFFORTS.includes(o.effort) ? ["--effort", o.effort] : []),
  ];
}

const SERVER_KEY = /^[A-Za-z0-9_-]{1,120}$/;
/** The settings a run with account connectors adds: the owner's hooks do not run for an agent. */
export const CLAUDE_ACCOUNT_SETTINGS = JSON.stringify({ disableAllHooks: true });

/** The file `--mcp-config` names. It holds the run's token, so it is written for the owner only and removed after the run. `alwaysLoad`: the tools are there from the first turn. */
export const claudeMcpConfig = (url: string, token: string) => JSON.stringify({ mcpServers: { [MCP_NAME]: { type: "http", url, alwaysLoad: true, headers: { Authorization: `Bearer ${token}` } } } });

/** `codex exec` reads the prompt from standard input ("-"). The token is in the environment, under the name given here. */
export function codexArgs(o: { url: string; folder: string; model: string; fullAccess?: boolean; apps?: string[] }): string[] {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/.test(o.url)) throw new ArgumentError("The address of the team's tools is not one on this computer.");
  const model = checkedModel(o.model);
  const server = `mcp_servers.${MCP_NAME}`;
  const apps = o.apps ?? [];
  if (apps.some((id) => !SERVER_KEY.test(id))) throw new ArgumentError("A connector of the ChatGPT account has an id that cannot be used.");
  return [
    "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
    "-s", o.fullAccess ? "danger-full-access" : "read-only", "-C", o.folder,
    // Its own tools are off: commands (unless the owner gave full access), and what the owner's plugins and apps would add.
    ...(o.fullAccess ? [] : ["--disable", "shell_tool"]), "--disable", "plugins", ...(apps.length ? [] : ["--disable", "apps"]),
    ...(model ? ["-m", model] : []),
    // A value that is not TOML is read as a plain string, so none of these needs quotes.
    "-c", "approval_policy=never",
    ...(o.fullAccess ? [] : ["-c", "web_search=disabled"]),
    "-c", `${server}.url=${o.url}`,
    "-c", `${server}.bearer_token_env_var=${TOKEN_ENV}`,
    "-c", `${server}.default_tools_approval_mode=approve`,
    "-c", `${server}.tool_timeout_sec=${TOOL_SECONDS}`,
    // Connectors of the owner's ChatGPT account (spec section 52): only the ones this agent was given, and only their reading
    // tools. Codex cannot stop to ask, so with "writes" a tool that changes something is refused.
    ...(apps.length ? ["-c", "apps._default.enabled=false", ...apps.flatMap((id) => ["-c", `apps.${id}.enabled=true`, "-c", `apps.${id}.default_tools_approval_mode=writes`])] : []),
    "-",
  ];
}

/** What Codex reads on standard input: it has no file for a system prompt, so the instructions come first and the task after them. */
export const codexInput = (system: string, task: string) => `${system}\n\n---\n\n# The task\n\n${task}`;

/** How a program is started: the file, its arguments, and whether Windows must take the arguments exactly as written. */
export interface Start { file: string; args: string[]; verbatim: boolean }

/** Characters `cmd.exe` gives a meaning to even inside quotes, or that end the line. None of our arguments needs one. */
const CMD_UNSAFE = /["%!\r\n\0]/;

/** One argument for a `.cmd` file: always in quotes, with a last backslash doubled so it does not swallow the quote. */
export function cmdQuote(arg: string): string {
  if (CMD_UNSAFE.test(arg)) throw new ArgumentError("A file name or setting has a character (\" % ! or a line break) that cannot be passed to the program safely on Windows.");
  return `"${arg.replace(/(\\+)$/, "$1$1")}"`;
}

/**
 * A `.exe` (and anything on a Mac) is started directly with its arguments as a list: no shell reads them.
 * A `.cmd` or `.bat` file, which is what `npm install -g` writes on Windows, can only be started by `cmd.exe`: the
 * whole line is built here with every part in quotes, and passed on exactly as written.
 */
export function startOf(program: string, args: string[], platform: string, comspec = ""): Start {
  if (!isWindows(platform) || !/\.(cmd|bat)$/i.test(program)) return { file: program, args, verbatim: false };
  const line = [program, ...args].map(cmdQuote).join(" ");
  // /d: no AutoRun commands. /s with the outer quotes: the line inside them is taken as it is.
  return { file: comspec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}

/** Ends the program and everything it started. On Windows `taskkill` walks the tree; elsewhere the program leads its own process group. */
export function stopCommand(pid: number, platform: string): { file: string; args: string[] } | { group: number } {
  return isWindows(platform) ? { file: "taskkill", args: ["/PID", String(pid), "/T", "/F"] } : { group: pid };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading what the program wrote

export interface CliResult { answer: string; error: string }

const SIGNED_OUT = /not logged in|please run \/login|claude auth login|codex login|log ?in (again|required)|authentication_error|invalid api key|401 unauthorized|oauth token (has )?(expired|revoked)|token_expired|refresh token/i;
/** True when what the program said means the owner has to sign in again. */
export const meansSignedOut = (text: string) => SIGNED_OUT.test(text);

const parse = (line: string): Record<string, any> | null => {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

/** The answer in Claude Code's `stream-json` lines: the last `result` line. Text it said before is used when there is none. */
export function readClaude(lines: string[]): CliResult {
  let answer = "", error = "", said = "";
  for (const line of lines) {
    const event = parse(line);
    if (!event) continue;
    if (event.type === "assistant") {
      const text = (Array.isArray(event.message?.content) ? event.message.content : []).filter((b: any) => b?.type === "text" && typeof b.text === "string").map((b: any) => b.text).join("").trim();
      if (text) said = text;
    } else if (event.type === "result") {
      const text = typeof event.result === "string" ? event.result.trim() : "";
      if (event.is_error === true || (typeof event.subtype === "string" && event.subtype !== "success")) error = text || String(event.subtype ?? "error").replace(/_/g, " "), answer = "";
      else answer = text, error = "";
    }
  }
  return { answer: answer || (error ? "" : said), error };
}

/** The answer in Codex's `--json` lines: the last message of the agent. A failed turn is an error until a later turn completes. */
export function readCodex(lines: string[]): CliResult {
  let answer = "", error = "";
  for (const line of lines) {
    const event = parse(line);
    if (!event) continue;
    if (event.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") answer = event.item.text.trim();
    else if (event.type === "turn.failed") error = String(event.error?.message ?? "The turn failed.");
    else if (event.type === "error") error = String(event.message ?? "Codex reported an error.");
    else if (event.type === "turn.completed") error = "";
  }
  return { answer: error ? "" : answer, error };
}

/** The tokens the program reported: Claude Code in its `result` lines, Codex in each `turn.completed` (spec section 61). */
export function countUsage(kind: SubscriptionKind, lines: string[], count: { addClaude(usage: unknown): void; addOpenAI(usage: unknown): void }): void {
  for (const line of lines) {
    if (!line.includes(kind === "claude-code" ? '"result"' : "turn.completed")) continue;
    const event = parse(line);
    if (kind === "claude-code" && event?.type === "result") count.addClaude(event.usage);
    else if (kind === "codex" && event?.type === "turn.completed") count.addOpenAI(event.usage);
  }
}

const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** `claude auth status --json`. Only `loggedIn` and the plan's name are read; the account's name and e-mail are not. */
export function claudeStatus(stdout: string): SubscriptionStatus {
  const value = parse(stdout.slice(Math.max(0, stdout.indexOf("{"))));
  if (!value || value.loggedIn !== true) return { state: "signedOut" };
  const plan = typeof value.subscriptionType === "string" && /^[a-z0-9 _-]{1,30}$/i.test(value.subscriptionType) ? title(value.subscriptionType) : "";
  if (plan) return { state: "ready", plan };
  return { state: "ready", note: "Signed in, without a subscription: its use is billed as that sign-in is." };
}

/** `codex login status`: "Logged in using ChatGPT", "Logged in using an API key - sk-…", "Not logged in". The line itself is never kept. */
export function codexStatus(output: string, exitCode: number | null): SubscriptionStatus {
  if (exitCode !== 0 || !/logged in/i.test(output) || /not logged in/i.test(output)) return { state: "signedOut" };
  if (/chatgpt/i.test(output)) return { state: "ready" };
  return { state: "ready", note: "Signed in with an API key, not a subscription: its use is billed to that key." };
}
