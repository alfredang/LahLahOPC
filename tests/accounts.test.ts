// Spec section 52: the connectors of the agent's own AI account.
import { describe, expect, it } from "vitest";
import {
  accountCalls, accountFor, accountOnly, accountTool, accountUrl, accountWords, accountsWith, claudeAccount, codexAccount, doorFor, nameKey, ownConnection, readsOnly, savedAnswer, serverKey, verdict,
  type Accounts,
} from "../shared/workforce/accounts";
import { GALLERY } from "../shared/workforce/gallery";
import { claudeArgs, codexArgs, ArgumentError } from "../shared/workforce/subscriptions";

const LIST = `Checking MCP server health…

claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Google Calendar: https://calendarmcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Slack: https://mcp.slack.com/mcp - ! Needs authentication
claude.ai Keyword Tool: Free SEO: https://mcp.keywordtool.io/guest - ✔ Connected
plugin:github:github: https://api.githubcopilot.com/mcp/ (HTTP) - ✘ Failed to connect — HTTP 400: bad request
notes: npx -y notes-server --stdio - ✔ Connected
`;
const gallery = (id: string) => { const g = GALLERY.find((x) => x.id === id)!; return { name: g.name, url: g.url }; };

describe("what an account has", () => {
  const claude = claudeAccount(LIST);
  it("reads Claude's list: the connected claude.ai ones are the account's, every server is one to leave out", () => {
    expect(claude.items).toEqual([{ name: "Gmail", key: "claude_ai_Gmail" }, { name: "Google Calendar", key: "claude_ai_Google_Calendar" }, { name: "Keyword Tool: Free SEO", key: "claude_ai_Keyword_Tool__Free_SEO" }]);
    expect(claude.others).toEqual(["claude_ai_Gmail", "claude_ai_Google_Calendar", "claude_ai_Slack", "claude_ai_Keyword_Tool__Free_SEO", "plugin_github_github", "notes"]);
    expect(claudeAccount("")).toEqual({ items: [], others: [] });
  });
  it("reads Codex's apps: usable and switched on, without ChatGPT's own", () => {
    expect(codexAccount([
      { id: "connector_2128", name: "Gmail", isAccessible: true, isEnabled: true },
      { id: "connector_947e", name: "Google Calendar", isAccessible: true, isEnabled: false },
      { id: "connector_openai_pages", name: "ChatGPT Space", isAccessible: true, isEnabled: true },
      { id: "asdk_app_1", name: "Notion", isAccessible: false, isEnabled: true },
      { id: "bad id", name: "X", isAccessible: true, isEnabled: true }, null, "text",
    ]).items).toEqual([{ name: "Gmail", key: "connector_2128" }]);
  });
  it("matches names without case, spaces and the claude.ai prefix", () => {
    expect(nameKey("claude.ai Google Calendar")).toBe("googlecalendar");
    expect(serverKey("claude.ai Google Calendar")).toBe("claude_ai_Google_Calendar");
    expect(accountFor(gallery("calendar"), claude)?.key).toBe("claude_ai_Google_Calendar");
    // A renamed ready-made connector is still found by its ready-made name.
    expect(accountFor({ ...gallery("gmail"), name: "Work mail" }, claude)?.key).toBe("claude_ai_Gmail");
    expect(accountFor(gallery("drive"), claude)).toBeNull();
    expect(accountFor({ name: "Mail", url: accountUrl("Gmail") }, claude)?.name).toBe("Gmail");
  });
});

describe("which way an agent reaches a connector", () => {
  const accounts: Accounts = { "claude-code": claudeAccount(LIST), codex: codexAccount([{ id: "connector_2128", name: "Gmail", isAccessible: true, isEnabled: true }]) };
  const gmail = gallery("gmail"), calendar = gallery("calendar"), drive = gallery("drive");
  it("uses the agent's own account when the owner did not connect it here", () => {
    expect(doorFor(gmail, "claude-code", false, accounts)).toEqual({ door: "account", item: { name: "Gmail", key: "claude_ai_Gmail" } });
    expect(doorFor(gmail, "codex", false, accounts)).toEqual({ door: "account", item: { name: "Gmail", key: "connector_2128" } });
  });
  it("uses the owner's own sign-in first: that is how another account is chosen", () => {
    expect(doorFor(gmail, "claude-code", true, accounts)).toEqual({ door: "own" });
  });
  it("leaves an agent with an API key, or an account without it, on the app's own way", () => {
    expect(doorFor(gmail, null, false, accounts)).toEqual({ door: "own" });
    expect(doorFor(calendar, "codex", false, accounts)).toEqual({ door: "own" });
    expect(doorFor(drive, "claude-code", false, {})).toEqual({ door: "own" });
  });
  it("has no other way for a connector that exists only in an account", () => {
    const only = { name: "Keyword Tool", url: accountUrl("Keyword Tool: Free SEO") };
    expect(doorFor(only, "claude-code", false, accounts).door).toBe("account");
    expect(doorFor(only, "codex", false, accounts)).toEqual({ door: "none" });
    expect(doorFor(only, null, false, accounts)).toEqual({ door: "none" });
  });
  it("knows what counts as the owner's own connection", () => {
    expect(ownConnection(gmail, false)).toBe(false);
    expect(ownConnection(gmail, true)).toBe(true);
    expect(ownConnection(gallery("firecrawl"), false)).toBe(true);
    expect(ownConnection({ url: "https://mcp.example.com/mcp" }, false)).toBe(true);
    expect(ownConnection({ url: "mac://rea" }, false)).toBe(true);
    expect(ownConnection({ url: accountUrl("Gmail") }, true)).toBe(false);
  });
  it("says it in words, and lists what only an account has", () => {
    expect(accountsWith(gmail, accounts)).toEqual(["claude-code", "codex"]);
    expect(accountWords(["claude-code", "codex"])).toBe("your Claude and ChatGPT accounts");
    expect(accountWords(["codex"])).toBe("your ChatGPT account");
    expect(accountOnly(accounts, [], GALLERY.map((g) => g.name))).toEqual([{ name: "Keyword Tool: Free SEO", kinds: ["claude-code"] }]);
    expect(accountOnly(accounts, [{ name: "Keywords", url: accountUrl("Keyword Tool: Free SEO") }], GALLERY.map((g) => g.name))).toEqual([]);
  });
});

describe("what runs without asking", () => {
  it("lets a tool through only when its name reads and does not change", () => {
    for (const tool of ["list_labels", "search_threads", "get_thread", "read_file_content", "notion-search", "list_drafts", "get_file_metadata", "download_file_content"]) expect(readsOnly(tool), tool).toBe(true);
    for (const tool of ["create_draft", "send_message", "delete_event", "update_file", "trash_thread", "label_thread", "get_and_delete", "share_file", "respond_to_event", "apply_migration", "foo"]) expect(readsOnly(tool), tool).toBe(false);
  });
  it("answers Claude Code's question in its form", () => {
    expect(JSON.parse(verdict(null, { q: "a" }))).toEqual({ behavior: "allow", updatedInput: { q: "a" } });
    expect(JSON.parse(verdict("No.", { q: "a" }))).toEqual({ behavior: "deny", message: "No." });
    expect(JSON.parse(verdict(null, "x"))).toEqual({ behavior: "allow", updatedInput: {} });
  });
  it("opens a connector's saved answer and no other file", () => {
    const home = "/Users/me";
    expect(savedAnswer("/Users/me/.claude/projects/-tmp-run/abc/tool-results/mcp-gmail-1.json", home)).toBe(true);
    expect(savedAnswer("C:\\Users\\me\\.claude\\projects\\run\\tool-results\\a.txt", "C:\\Users\\me")).toBe(true);
    for (const file of ["/Users/me/.claude/settings.json", "/Users/me/.claude/projects/x/tool-results/../../../../.ssh/id_rsa", "/Users/me/Documents/tool-results/a.txt", "/etc/passwd", "/Users/me/.claude/projects/x/notes.md", "", 7]) expect(savedAnswer(file, home), String(file)).toBe(false);
  });
  it("finds the connector and the tool in a tool's name", () => {
    const items = claudeAccount(LIST).items;
    expect(accountTool("mcp__claude_ai_Gmail__list_labels", items)).toEqual({ item: items[0], tool: "list_labels" });
    expect(accountTool("mcp__claude_ai_Keyword_Tool__Free_SEO__keyword__volume", items)?.tool).toBe("keyword__volume");
    expect(accountTool("mcp__claude_ai_Slack__send", items)).toBeNull();
    expect(accountTool("Bash", items)).toBeNull();
  });
});

describe("how the programs are started", () => {
  const base = { systemFile: "/t/system.txt", mcpFile: "/t/mcp.json", model: "claude-haiku-5-5", effort: "" };
  it("starts Claude Code with the account's connectors of this agent only, and the app's check before a tool runs", () => {
    const args = claudeArgs({ ...base, account: { servers: ["claude_ai_Gmail"], others: ["claude_ai_Gmail", "claude_ai_Slack", "plugin_github_github"], settingsFile: "/t/settings.json", approveTool: "approve" } });
    expect(args).not.toContain("--strict-mcp-config");
    expect(args.slice(args.indexOf("--setting-sources"), args.indexOf("--setting-sources") + 4)).toEqual(["--setting-sources", "user", "--settings", "/t/settings.json"]);
    expect(args.slice(args.indexOf("--tools"), args.indexOf("--disallowedTools"))).toEqual(["--tools", "ToolSearch,Read", "--allowedTools", "mcp__team", "ToolSearch", "--permission-mode", "default", "--permission-prompt-tool", "mcp__team__approve"]);
    expect(args.slice(args.indexOf("--disallowedTools"), args.indexOf("--disable-slash-commands"))).toEqual(["--disallowedTools", "mcp__claude_ai_Slack", "mcp__plugin_github_github"]);
  });
  it("starts it as before without one", () => {
    const args = claudeArgs(base);
    expect(args).toContain("--strict-mcp-config");
    expect(args.slice(args.indexOf("--setting-sources"), args.indexOf("--setting-sources") + 2)).toEqual(["--setting-sources", ""]);
    expect(args).not.toContain("--disallowedTools");
  });
  it("refuses a name that could not be a server's", () => {
    expect(() => claudeArgs({ ...base, account: { servers: ["a b"], others: [], settingsFile: "/t/s.json", approveTool: "approve" } })).toThrow(ArgumentError);
    expect(() => codexArgs({ url: "http://127.0.0.1:5000/mcp", folder: "/t", model: "", apps: ["x=1"] })).toThrow(ArgumentError);
  });
  it("starts Codex with this agent's apps only, reading only", () => {
    const args = codexArgs({ url: "http://127.0.0.1:5000/mcp", folder: "/t", model: "", apps: ["connector_2128"] });
    expect(args.filter((a, i) => a === "apps" && args[i - 1] === "--disable")).toEqual([]);
    expect(args.filter((a) => a.startsWith("apps."))).toEqual(["apps._default.enabled=false", "apps.connector_2128.enabled=true", "apps.connector_2128.default_tools_approval_mode=writes"]);
    const none = codexArgs({ url: "http://127.0.0.1:5000/mcp", folder: "/t", model: "" });
    expect(none.join(" ")).toContain("--disable apps");
    expect(none.some((a) => a.startsWith("apps."))).toBe(false);
  });
});

describe("the steps of a run", () => {
  const items = [{ name: "Gmail", key: "claude_ai_Gmail" }];
  it("reads Claude Code's calls to the account's connectors", () => {
    const lines = [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__claude_ai_Gmail__list_labels", input: {} }, { type: "tool_use", name: "mcp__lahlah__board_list", input: {} }] } }),
      "not json",
    ];
    expect(accountCalls("claude-code", lines, items)).toEqual([{ title: "Gmail: list_labels", detail: "{}" }]);
  });
  it("reads Codex's, and says when a change was not done", () => {
    const apps = [{ name: "Gmail", key: "connector_2128" }];
    const lines = [
      JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "codex_apps", tool: "gmail.list_labels", status: "completed", arguments: {} } }),
      JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "codex_apps", tool: "gmail.create_draft", status: "failed", error: { message: "MCP tool call requires approval, but approval policy is never" } } }),
      JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "lahlah", tool: "board_list", status: "completed" } }),
    ];
    const calls = accountCalls("codex", lines, apps);
    expect(calls.map((c) => c.title)).toEqual(["Gmail: gmail.list_labels", "Not done: Gmail, gmail.create_draft"]);
    expect(calls[1]!.detail).toContain("can only read from Gmail");
  });
});
