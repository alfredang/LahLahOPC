// The connectors of the owner's own AI accounts (spec section 52). An agent on a Claude subscription uses the
// connectors the owner signed in to in Claude, and an agent on an OpenAI subscription those of ChatGPT, without a
// sign-in in this app. The app never sees their sign-ins: Claude Code and Codex hold them and make the calls.
import { galleryItem } from "./gallery";
import type { SubscriptionKind } from "./subscriptions";
import { cut, type Connector } from "./types";

/** One connector of an account. `key` is how the program names it: Claude Code's server name as it stands in tool names, or Codex's app id. */
export interface AccountConnector { name: string; key: string }
/** What one account has. `others` is every server of Claude Code as it stands in tool names: a run leaves out the ones its agent was not given. */
export interface AccountList { items: AccountConnector[]; others: string[] }
export type Accounts = Partial<Record<SubscriptionKind, AccountList>>;

/** A connector that exists only in an account: `account:` and its name. It has no address and no sign-in of its own. */
export const ACCOUNT_SCHEME = "account:";
export const isAccount = (url: string) => url.startsWith(ACCOUNT_SCHEME);
export const accountUrl = (name: string) => ACCOUNT_SCHEME + name.trim();

export const ACCOUNT_LABEL: Record<SubscriptionKind, string> = { "claude-code": "Claude", codex: "ChatGPT" };

/** Two names are the same connector when they match without "claude.ai", case, spaces and signs. */
export const nameKey = (name: string) => name.replace(/^claude\.ai\s+/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** A server's name as Claude Code writes it in a tool's name: `mcp__<this>__<tool>`. */
export const serverKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "_");

const KEY = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * `claude mcp list`, one server per line: `<name>: <address or command> - ✔ Connected`.
 * The account's connectors are the connected ones named "claude.ai …"; every server is in `others`.
 */
export function claudeAccount(text: string): AccountList {
  const items: AccountConnector[] = [], others: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const end = line.lastIndexOf(" - ");
    if (end < 0) continue;
    const head = line.slice(0, end), state = line.slice(end + 3);
    const at = head.indexOf(": http") >= 0 ? head.indexOf(": http") : head.indexOf(": ");
    const name = (at < 0 ? "" : head.slice(0, at)).trim();
    if (!name) continue;
    const key = serverKey(name);
    if (!others.includes(key)) others.push(key);
    if (/^claude\.ai\s+\S/i.test(name) && /Connected/.test(state) && !items.some((i) => i.key === key)) items.push({ name: name.replace(/^claude\.ai\s+/i, ""), key });
  }
  return { items, others };
}

/** Codex's `app/list`: the apps the ChatGPT account can use and has switched on. ChatGPT's own (`connector_openai_…`) are no connectors. */
export function codexAccount(apps: unknown[]): AccountList {
  const items: AccountConnector[] = [];
  for (const app of apps) {
    const a = app as { id?: unknown; name?: unknown; isAccessible?: unknown; isEnabled?: unknown };
    if (typeof a?.id !== "string" || typeof a.name !== "string" || a.isAccessible !== true || a.isEnabled === false) continue;
    if (!KEY.test(a.id) || a.id.startsWith("connector_openai_") || !a.name.trim() || items.some((i) => i.key === a.id)) continue;
    items.push({ name: cut(a.name.trim(), 80), key: a.id });
  }
  return { items, others: [] };
}

/** The names a connector goes by: its own, and the ready-made one's when it was renamed. */
const namesOf = (connector: Pick<Connector, "name" | "url">) =>
  [isAccount(connector.url) ? connector.url.slice(ACCOUNT_SCHEME.length) : "", galleryItem(connector.url)?.name ?? "", connector.name].map(nameKey).filter(Boolean);

/** The account's connector that is this one, if the account has it. */
export function accountFor(connector: Pick<Connector, "name" | "url">, list: AccountList | undefined): AccountConnector | null {
  if (!list) return null;
  // An account connector is found by the name it was added with; a ready-made one by its ready-made name first.
  for (const key of namesOf(connector)) {
    const found = list.items.find((i) => nameKey(i.name) === key);
    if (found) return found;
  }
  return null;
}

/**
 * True when the owner connected a connector in the app itself. `stored` says whether a key or a sign-in is kept for it.
 * A program, an address the owner typed and a ready-made one that works without a key are always the app's own.
 */
export function ownConnection(connector: Pick<Connector, "url">, stored: boolean): boolean {
  if (isAccount(connector.url)) return false;
  if (connector.url.startsWith("mac://") || stored) return true;
  const item = galleryItem(connector.url);
  return !item || item.connect === "none" || item.connect === "program";
}

/** In words, for the Connectors page: "your Claude account", "your Claude and ChatGPT accounts". */
export const accountWords = (kinds: SubscriptionKind[]) => (kinds.length > 1 ? `your ${kinds.map((k) => ACCOUNT_LABEL[k]).join(" and ")} accounts` : `your ${ACCOUNT_LABEL[kinds[0] ?? "claude-code"]} account`);

/** The account connectors the app has no ready-made card for and the company has not added yet, by name, with the accounts that have each. */
export function accountOnly(accounts: Accounts, connectors: Pick<Connector, "name" | "url">[], readyNames: string[]): { name: string; kinds: SubscriptionKind[] }[] {
  const taken = new Set([...readyNames, ...connectors.flatMap((c) => namesOf(c))].map(nameKey));
  const found = new Map<string, { name: string; kinds: SubscriptionKind[] }>();
  for (const kind of ["claude-code", "codex"] as SubscriptionKind[]) {
    for (const item of accounts[kind]?.items ?? []) {
      const key = nameKey(item.name);
      if (taken.has(key)) continue;
      const entry = found.get(key) ?? { name: item.name, kinds: [] };
      if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
      found.set(key, entry);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type Door = { door: "own" } | { door: "account"; item: AccountConnector } | { door: "none" };

/**
 * Which way an agent reaches a connector.
 * The owner's own sign-in or key in this app comes first: that is how they choose another account.
 * Without one, an agent on a subscription uses its own account's connector. An agent with an API key has no account.
 */
export function doorFor(connector: Pick<Connector, "name" | "url">, kind: SubscriptionKind | null, own: boolean, accounts: Accounts): Door {
  const item = kind ? accountFor(connector, accounts[kind]) : null;
  if (isAccount(connector.url)) return item ? { door: "account", item } : { door: "none" };
  if (own || !item) return { door: "own" };
  return { door: "account", item };
}

/** The accounts that have this connector, for the Connectors page. */
export const accountsWith = (connector: Pick<Connector, "name" | "url">, accounts: Accounts): SubscriptionKind[] =>
  (["claude-code", "codex"] as SubscriptionKind[]).filter((kind) => accountFor(connector, accounts[kind]));

const READ_WORDS = new Set(["get", "list", "search", "read", "find", "fetch", "query", "lookup", "view", "show", "describe", "check", "count", "download", "export", "retrieve", "whoami", "status", "suggest"]);
const CHANGE_WORDS = new Set(["create", "update", "delete", "send", "write", "add", "remove", "set", "post", "put", "patch", "move", "trash", "untrash", "archive", "share", "reply", "forward", "label", "unlabel", "mark", "unmark", "apply", "run", "execute", "deploy", "publish", "upload", "import", "insert", "append", "clear", "copy", "rename", "cancel", "respond", "invite", "merge", "save", "edit", "modify", "restore", "pause", "reset", "revoke", "rotate", "start", "stop", "restart", "generate", "make", "request", "submit", "enable", "disable", "pin", "unpin", "duplicate", "resolve", "book", "pay", "refund", "charge", "transfer"]);

/**
 * True when a tool's name says it only reads. An account's connector does not tell the app what a tool does, so the
 * name decides: a reading word and no changing word. Anything else waits for the owner's yes.
 */
export function readsOnly(tool: string): boolean {
  const words = tool.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.some((w) => READ_WORDS.has(w)) && !words.some((w) => CHANGE_WORDS.has(w));
}

/** The name of the tool Claude Code asks before it runs a tool it was not told it may use. Only the app answers it. */
export const APPROVE_TOOL = "approve";
/** What Claude Code expects back from that tool. */
export const verdict = (refusal: string | null, input: unknown) =>
  JSON.stringify(refusal === null ? { behavior: "allow", updatedInput: input && typeof input === "object" && !Array.isArray(input) ? input : {} } : { behavior: "deny", message: refusal });

/** `mcp__<server>__<tool>` in its two parts. A server's name has no double underscore in it once written this way… unless its own name had one, so the known keys decide. */
export function accountTool(name: string, items: AccountConnector[]): { item: AccountConnector; tool: string } | null {
  if (!name.startsWith("mcp__")) return null;
  const rest = name.slice(5);
  const item = items.filter((i) => rest.startsWith(`${i.key}__`)).sort((a, b) => b.key.length - a.key.length)[0];
  return item && rest.length > item.key.length + 2 ? { item, tool: rest.slice(item.key.length + 2) } : null;
}

/**
 * Claude Code saves a connector's long answer to a file under its own folder and tells the agent to read it there.
 * True only for such a file: `<home>/.claude/projects/<any>/…/tool-results/<file>`, with no step back up.
 */
export function savedAnswer(file: unknown, home: string): boolean {
  if (typeof file !== "string" || !home) return false;
  const parts = file.replace(/\\/g, "/").split("/"), root = `${home.replace(/\\/g, "/").replace(/\/+$/, "")}/.claude/projects/`;
  return file.replace(/\\/g, "/").startsWith(root) && !parts.includes("..") && !parts.includes(".") && parts.slice(0, -1).includes("tool-results") && parts[parts.length - 1] !== "";
}

export const NOT_GIVEN = (agent: string, tool: string) => `${agent} was not given ${tool || "this tool"}. Nothing was done.`;
/** Codex cannot stop to ask the owner, so through the ChatGPT account an agent only reads. */
export const CODEX_READS = (connector: string) =>
  `Through your ChatGPT account an agent can only read from ${connector}. Nothing was changed. To let it make changes, connect ${connector} in LahLah OPC itself (Plugins ▸ Connectors): every change then waits for your yes.`;

/** A few lines for the agent's instructions about the connectors it has through the account. */
export function accountPrompt(kind: SubscriptionKind, names: string[]): string {
  if (!names.length) return "";
  const list = names.join(", ");
  return kind === "claude-code"
    ? `# Connectors of the owner's Claude account\n\nYou also have these connectors: ${list}. Their tools are named mcp__claude_ai_<connector>__<tool>; search for one by that name when you need it. A tool that sends, changes or deletes something waits for the owner's yes.`
    : `# Connectors of the owner's ChatGPT account\n\nYou also have these connectors: ${list}. Here you can only read through them. When the task needs a change (a draft, an event, a file), do not try again: say in your answer exactly what you would have done, so the owner can do it.`;
}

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

export interface AccountCall { title: string; detail: string }

/** The calls an agent made to its account's connectors, read from what the program wrote, for the run's steps. */
export function accountCalls(kind: SubscriptionKind, lines: string[], items: AccountConnector[]): AccountCall[] {
  const calls: AccountCall[] = [];
  for (const line of lines) {
    const event = parse(line);
    if (!event) continue;
    if (kind === "claude-code") {
      if (event.type !== "assistant" || !Array.isArray(event.message?.content)) continue;
      for (const block of event.message.content) {
        const found = block?.type === "tool_use" && typeof block.name === "string" ? accountTool(block.name, items) : null;
        if (found) calls.push({ title: `${found.item.name}: ${found.tool}`, detail: cut(JSON.stringify(block.input ?? {}), 2000) });
      }
    } else if (event.type === "item.completed" && event.item?.type === "mcp_tool_call" && event.item.server === "codex_apps" && typeof event.item.tool === "string") {
      const tool: string = event.item.tool, app = nameKey(tool.split(/[./]/)[0] ?? "");
      const item = items.find((i) => nameKey(i.name) === app || nameKey(i.name).endsWith(app)) ?? null;
      const name = item?.name ?? "ChatGPT account";
      const refused = event.item.status === "failed" && /requires approval/i.test(String(event.item.error?.message ?? ""));
      if (refused) calls.push({ title: `Not done: ${name}, ${tool}`, detail: CODEX_READS(name) });
      else calls.push({ title: `${name}: ${tool}${event.item.status === "failed" ? " (failed)" : ""}`, detail: cut(JSON.stringify(event.item.arguments ?? {}), 2000) });
    }
  }
  return calls;
}
