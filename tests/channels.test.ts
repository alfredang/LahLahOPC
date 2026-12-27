// Chats with agents on the owner's phone, against stand-ins on this computer. No real chat app, no real token.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Channels, type ChannelsDeps } from "../electron/channels";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName } from "../electron/workforceStore";
import { EARLIER, parts, readChannels, slackSetup, toSlack, toTelegram, withEarlier, type ChannelLink, type ChannelTokens } from "../shared/workforce/channels";
import { emptyData } from "../shared/planner";
import { STOPPED } from "../shared/workforce/engine";
import { newConnector } from "../shared/workforce/team";
import type { Ask, Run, Team } from "../shared/workforce/types";
import { DISCORD_TOKEN, SLACK_TOKENS, TELEGRAM_TOKEN, chatServer } from "./chatStub";
import { say, serve, toolCall, toolMessages, trio } from "./stub";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
const until = async (probe: () => unknown, what = "it") => {
  for (let i = 0; i < 300; i++) {
    if (probe()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Waited too long for ${what}`);
};
const rest = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/** Channels with an agent that answers by a script. */
async function setup(answer: (input: string, signal: AbortSignal) => Promise<string> | string = () => "Done.") {
  const server = await chatServer();
  const { team, nova } = trio();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channels-"));
  let links: Record<string, ChannelLink> = {};
  const tokens = new Map<string, ChannelTokens>(), inputs: string[] = [], answers: [string, boolean][] = [];
  const agents = [...team.members];
  const deps: ChannelsDeps = {
    fetch, socket: (url) => new WebSocket(url), api: server.api, dir, second: 5, changed: () => {},
    links: () => links, saveLinks: (l) => void (links = l),
    tokens: (key) => tokens.get(key) ?? null, saveTokens: (key, t) => void (t ? tokens.set(key, t) : tokens.delete(key)),
    agent: (id) => agents.find((m) => m.id === id),
    answer: (id, yes) => { answers.push([id, yes]); channels.answered(id, yes ? "yes" : "no"); },
    run: (_id, input, _kind, signal) => {
      inputs.push(input);
      return { runId: `run${inputs.length}`, done: Promise.resolve(answer(input, signal)).then((output) => ({ status: "succeeded", output, error: "" }) as Run) };
    },
  };
  const channels = new Channels(deps);
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }), () => server.close(), () => channels.close());
  const key = `telegram:${nova.id}`;
  return { server, channels, deps, dir, tokens, inputs, answers, nova, agents, key, link: (k = key) => links[k], code: (k = key) => channels.status[k]?.code ?? "" };
}
async function paired(answer?: Parameters<typeof setup>[0]) {
  const t = await setup(answer);
  expect(await t.channels.connect({ kind: "telegram", memberId: t.nova.id }, { token: ` ${TELEGRAM_TOKEN} ` })).toMatchObject({ ok: true });
  await until(() => t.code());
  t.server.telegram(`/start ${t.code()}`);
  await until(() => t.server.sent("telegram").length === 1, "the greeting");
  return t;
}

describe("pairing", () => {
  it("answers only the person who sent the code, and never a group", async () => {
    const t = await setup();
    await t.channels.connect({ kind: "telegram", memberId: t.nova.id }, { token: TELEGRAM_TOKEN });
    await until(() => t.channels.status[t.key].state === "on", "the line, before anyone writes");
    const code = t.code();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    t.server.telegram("hello", 8);
    t.server.telegram(code, 9, { chat: { id: -5, type: "group" } });
    t.server.telegram("/start", 8);
    await rest();
    expect([t.server.sent("telegram"), t.link().user]).toEqual([[], ""]);
    t.server.telegram(code.toLowerCase());
    await until(() => t.link().user === "7");
    await until(() => t.server.sent("telegram").length === 1);
    expect(t.server.sent("telegram")[0]).toMatch(/^Connected\. I am Nova, Researcher\. Send me a task\./);
    expect(t.link()).toMatchObject({ bot: "nova_test_bot", botId: "123456", chat: "7", name: "Sam", sendsScheduled: true });
    // The code is used up, and nobody else gets a word.
    t.server.telegram(code, 8);
    t.server.telegram("What is the password?", 8);
    t.server.press("yes x", 8);
    await rest();
    expect([t.code(), t.inputs, t.server.sent("telegram").length, t.link().user]).toEqual(["", [], 1, "7"]);
  });

  it("ends the code after five wrong tries", async () => {
    const t = await setup();
    await t.channels.connect({ kind: "telegram", memberId: t.nova.id }, { token: TELEGRAM_TOKEN });
    const code = t.code();
    for (let i = 0; i < 5; i++) t.server.telegram("/start AAAAAAAA", 8);
    await until(() => !t.code());
    t.server.telegram(code);
    await rest();
    expect(t.link().user).toBe("");
    expect(t.channels.newCode(t.key).ok).toBe(true);
    expect(t.code()).not.toBe(code);
  });

  it("refuses a wrong token, a bot that is in use, and says so without the token", async () => {
    const t = await setup();
    const [, , quill] = t.agents, at = { kind: "telegram" as const, memberId: t.nova.id };
    expect(await t.channels.connect(at, { token: "nonsense" })).toMatchObject({ error: expect.stringContaining("not a bot token") });
    expect(await t.channels.connect(at, { token: "1:wrong" })).toMatchObject({ error: "Telegram does not know this token. Copy it again from BotFather." });
    t.server.state.webhook = "https://x";
    expect(await t.channels.connect(at, { token: TELEGRAM_TOKEN })).toMatchObject({ error: expect.stringContaining("Another service") });
    t.server.state.webhook = "";
    t.server.state.conflict = true;
    expect(await t.channels.connect(at, { token: TELEGRAM_TOKEN })).toMatchObject({ error: expect.stringContaining("Another program") });
    t.server.state.conflict = false;
    expect([t.tokens.size, t.link()]).toEqual([0, undefined]);
    await t.channels.connect(at, { token: TELEGRAM_TOKEN });
    expect(await t.channels.connect({ kind: "telegram", memberId: quill.id }, { token: TELEGRAM_TOKEN })).toMatchObject({ error: "Nova already uses this bot. Each agent needs its own." });
    await t.server.close();
    const r = await t.channels.connect({ kind: "telegram", memberId: quill.id }, { token: "2:other" });
    expect(r).toEqual({ ok: false, error: "No connection to Telegram. Check your internet connection and try again." });
  });
});

describe("a chat", () => {
  it("runs messages that come together as one task, goes on with the conversation, and forgets it on /new", async () => {
    const t = await paired((input) => (input.startsWith("Hi") ? "**Kites** & more" : "Second."));
    t.server.telegram("Hi");
    t.server.telegram("two kites please");
    await until(() => t.server.sent("telegram").length === 2);
    expect(t.inputs).toEqual(["Hi\n\ntwo kites please"]);
    expect(t.server.sent("telegram")[1]).toBe("<b>Kites</b> &amp; more");
    expect(t.server.calls.some((c) => c.method === "sendChatAction" && c.body.action === "typing")).toBe(true);
    const file = path.join(t.dir, `telegram-${t.nova.id}.json`);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    t.server.telegram("And blue?");
    await until(() => t.server.sent("telegram").length === 3);
    expect(t.inputs[1]).toBe(`And blue?${EARLIER}Owner: Hi\n\ntwo kites please\n\nYou: **Kites** & more`);
    t.server.telegram("/new");
    await until(() => t.server.sent("telegram").length === 4);
    expect(fs.existsSync(file)).toBe(false);
    t.server.telegram("", 7, { voice: {} });
    await until(() => t.server.sent("telegram").length === 5);
    expect(t.server.sent("telegram")[4]).toBe("I can only read text here.");
  });

  it("/stop ends the task and its answer is not sent", async () => {
    let ended = false;
    const t = await paired((_input, signal) => new Promise((r) => signal.addEventListener("abort", () => { ended = true; r("late"); })));
    t.server.telegram("/stop");
    await until(() => t.server.sent("telegram").at(-1) === "Nothing is running.");
    t.server.telegram("Long work");
    await until(() => t.inputs.length === 1);
    t.server.telegram("/stop");
    await until(() => t.server.sent("telegram").at(-1) === "Stopped.");
    await rest();
    expect([ended, t.server.sent("telegram").includes("late")]).toEqual([true, false]);
  });

  it("a switched-off agent says so, and a removed bot is quiet", async () => {
    const t = await paired();
    t.agents[t.agents.indexOf(t.nova)] = { ...t.nova, enabled: false };
    t.server.telegram("Work");
    await until(() => t.server.sent("telegram").at(-1) === "This agent is switched off in LahLah OPC.");
    t.channels.disconnect(t.key);
    t.server.telegram("Hello?");
    await rest();
    expect([t.link(), t.tokens.size, t.server.sent("telegram").length, t.channels.status]).toEqual([undefined, 0, 2, {}]);
  });

  it("tries again when Telegram asks to wait, sends plain text when it refuses the formatting, and splits a long answer", async () => {
    const long = `${"word ".repeat(1000)}end`;
    const t = await paired((input) => (input.startsWith("long") ? long : "**x**"));
    t.server.state.refuse = { status: 429, json: { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 1 } }, times: 1 };
    t.server.telegram("a");
    await until(() => t.server.sent("telegram").filter((s) => s === "<b>x</b>").length === 2);
    t.server.state.refuse = { status: 400, json: { ok: false, error_code: 400, description: "can't parse" }, times: 1 };
    t.server.telegram("b");
    await until(() => t.server.sent("telegram").at(-1) === "**x**");
    t.server.telegram("long");
    await until(() => t.server.sent("telegram").at(-1)?.endsWith("end"));
    expect(t.server.sent("telegram").slice(-2).join(" ")).toBe(long);
  });

  it("scheduled results go to the chat unless switched off", async () => {
    const t = await paired();
    const run = { origin: "schedule", memberId: t.nova.id, status: "succeeded", output: "Good morning", error: "" } as Run;
    t.channels.finished(run);
    await until(() => t.server.sent("telegram").at(-1) === "Good morning");
    t.channels.setScheduled(t.key, false);
    t.channels.finished({ ...run, output: "Again" });
    await rest();
    expect(t.server.sent("telegram").at(-1)).toBe("Good morning");
  });
});

describe("questions", () => {
  const ask = (value: string): Ask => ({ id: crypto.randomUUID(), runId: "run1", agent: "Nova", connectorId: "c", connector: "Mail", tool: "send", details: [{ name: "to", value }], at: "" });
  const waiting = async () => {
    const t = await paired(() => new Promise(() => {}));
    t.server.telegram("Send it");
    await until(() => t.inputs.length === 1);
    await rest(10);
    return t;
  };
  const buttons = (t: Awaited<ReturnType<typeof waiting>>) => t.server.calls.filter((c) => c.method === "sendMessage").at(-1)!.body.reply_markup?.inline_keyboard[0] ?? [];

  it("are asked with buttons, and only the owner's press counts, once", async () => {
    const t = await waiting(), q = ask("sam@example.com");
    t.channels.ask(q, "another run");
    t.channels.ask(q, "run1");
    await until(() => buttons(t).length === 2);
    expect(t.server.sent("telegram").length).toBe(2);
    expect(t.server.sent("telegram")[1]).toContain("sam@example.com");
    t.server.press(buttons(t)[0].callback_data, 8);
    await rest();
    expect(t.answers).toEqual([]);
    t.server.press(`yes ${q.id}`);
    await until(() => t.server.sent("telegram").at(-1) === "Allowed.");
    expect(t.answers).toEqual([[q.id, true]]);
    await until(() => t.server.calls.some((c) => c.method === "editMessageReplyMarkup"));
    t.server.press(`no ${q.id}`);
    await until(() => t.server.sent("telegram").at(-1) === "This was already answered.");
    expect(t.answers.length).toBe(1);
  });

  it("too long to show in full cannot be allowed from the phone", async () => {
    const t = await waiting(), q = ask("x".repeat(8000));
    t.channels.ask(q, "run1");
    await until(() => buttons(t).length === 1);
    expect(buttons(t)[0].text).toBe("Don't allow");
    t.server.press(`yes ${q.id}`);
    await rest();
    expect(t.answers).toEqual([]);
  });

  it("no answer in time is said in the chat, and /stop is a no", async () => {
    const t = await waiting(), q = ask("a"), q2 = ask("b");
    t.channels.ask(q, "run1");
    t.channels.answered(q.id, "late");
    await until(() => t.server.sent("telegram").at(-1) === "No answer in 10 minutes. Nothing was done.");
    t.channels.ask(q2, "run1");
    t.server.telegram("/stop");
    await until(() => t.answers.length === 1);
    expect(t.answers).toEqual([[q2.id, false]]);
  });
});

describe("Discord", () => {
  it("pairs, chats and asks in direct messages, and goes on where a broken line ended", async () => {
    const t = await setup(() => "Hello from Nova."), key = `discord:${t.nova.id}`;
    expect(await t.channels.connect({ kind: "discord", memberId: t.nova.id }, { token: "x".repeat(30) })).toMatchObject({ error: expect.stringContaining("does not know this token") });
    expect(await t.channels.connect({ kind: "discord", memberId: t.nova.id }, { token: DISCORD_TOKEN })).toEqual({ ok: true, value: undefined });
    await until(() => t.channels.status[key]?.state === "on");
    expect(t.server.live().got[0]).toMatchObject({ op: 2, d: { intents: 4096 } });
    const sam = { id: "7", username: "sam", global_name: "Sam" };
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content: t.code(key), guild_id: "1" });
    await rest();
    expect(t.link(key).user).toBe("");
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content: t.code(key) });
    await until(() => t.server.sent("discord").length === 1);
    expect(t.link(key)).toMatchObject({ chat: "55", user: "7", name: "Sam", botId: "900" });
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: { id: "900", bot: true }, content: "me" });
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content: "Hi" });
    await until(() => t.server.sent("discord").at(-1) === "Hello from Nova.");
    expect(t.inputs).toEqual(["Hi"]);
    expect(t.server.calls.find((c) => c.method === "POST channels/55/messages")!.body.allowed_mentions).toEqual({ parse: [] });
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content: "stop" });
    await until(() => t.server.sent("discord").at(-1) === "Nothing is running.");
    t.server.discord("INTERACTION_CREATE", { type: 3, id: "i1", token: "tk", channel_id: "55", user: sam, data: { custom_id: "yes gone" } });
    await until(() => t.server.sent("discord").at(-1) === "This was already answered.");
    expect(t.server.calls.find((c) => c.method === "POST interactions/i1/tk/callback")!.body).toEqual({ type: 6 });
    // Discord moves the bot to another server: the session goes on there.
    t.server.live().send({ op: 7 });
    await until(() => t.server.live()?.path.startsWith("/discord-resume") && t.server.live().got.length);
    expect(t.server.live().got[0]).toMatchObject({ op: 6, d: { session_id: "s1", seq: 5 } });
    t.server.live().close(4004);
    await until(() => t.channels.status[key].state === "failed");
    expect(t.channels.status[key].problem).toContain("Reset it");
  });
});

describe("Slack", () => {
  it("pairs, chats and asks in direct messages, and takes an event only once", async () => {
    let go = (_: string) => {};
    const t = await setup((input) => (input === "Ask" ? new Promise((r) => (go = r)) : "*Hi* <!channel>")), key = `slack:${t.nova.id}`;
    const at = { kind: "slack" as const, memberId: t.nova.id };
    expect(await t.channels.connect(at, { token: "xoxb-1" })).toMatchObject({ error: "Paste the app token first." });
    expect(await t.channels.connect(at, { token: "xapp-1", appToken: "xapp-1" })).toMatchObject({ error: expect.stringContaining("starts with xoxb-") });
    expect(await t.channels.connect(at, { ...SLACK_TOKENS, appToken: "xapp-wrong" })).toMatchObject({ error: "Slack does not accept the app token (xapp-…). Copy it again." });
    expect((await t.channels.connect(at, SLACK_TOKENS)).ok).toBe(true);
    await until(() => t.channels.status[key]?.state === "on");
    const write = (text: string, id: string, more = {}) => t.server.slack("events_api", { event_id: id, event: { type: "message", channel_type: "im", channel: "D1", user: "U7", text, ...more } });
    write(t.code(key), "e0", { channel_type: "channel" });
    await rest();
    expect(t.link(key).user).toBe("");
    write(t.code(key), "e1");
    await until(() => t.server.sent("slack").length === 1);
    write("a &lt; b <https://x.sg|x.sg>", "e2");
    write("a &lt; b <https://x.sg|x.sg>", "e2");
    write("me", "e3", { bot_id: "B1" });
    await until(() => t.server.sent("slack").length === 2);
    await rest();
    expect(t.inputs).toEqual(["a < b https://x.sg"]);
    expect(t.server.sent("slack")[1]).toBe("*Hi* &lt;!channel&gt;");
    expect(t.server.live().got.every((m) => m.envelope_id)).toBe(true);
    write("new", "e4");
    write("Ask", "e5");
    await until(() => t.inputs.length === 2);
    await rest(10);
    const q: Ask = { id: crypto.randomUUID(), runId: "run2", agent: "Nova", connectorId: "c", connector: "Mail", tool: "send", details: [], at: "" };
    t.channels.ask(q, "run2");
    await until(() => t.server.calls.at(-1)?.body.blocks?.[1]);
    const value = t.server.calls.at(-1)!.body.blocks[1].elements[0].value;
    t.server.slack("interactive", { type: "block_actions", user: { id: "U8" }, channel: { id: "D1" }, actions: [{ value }] });
    t.server.slack("interactive", { type: "block_actions", user: { id: "U7" }, channel: { id: "D1" }, actions: [{ value }] });
    await until(() => t.answers.length === 1);
    expect(t.answers).toEqual([[q.id, true]]);
    go("ok");
  });

  it("fills in the app's settings with only what the chat needs", () => {
    const manifest = JSON.parse(new URL(slackSetup("Nova")).searchParams.get("manifest_json")!);
    expect(manifest.oauth_config.scopes.bot).toEqual(["chat:write", "im:history"]);
    expect(manifest.settings).toMatchObject({ socket_mode_enabled: true, event_subscriptions: { bot_events: ["message.im"] } });
  });
});

describe("in the app", () => {
  async function app(change: (t: Team) => Team, answer: Parameters<typeof serve>[0]) {
    const server = await chatServer(), models = await serve(answer);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channels-app-"));
    const store = new WorkforceStore(dir, { available: () => true, encrypt: (s) => Buffer.from(s).reverse(), decrypt: (b) => Buffer.from(b).reverse().toString() });
    store.setTeam(change(trio().team));
    store.setDevice({ consent: true, baseUrls: { openai: `${models.url}/v1` } });
    store.setSecret(secretName.provider("openai"), "sk-test");
    const host = new WorkforceHost({ store, planner: { get: emptyData, set: () => {} }, fetch, openBrowser: async () => {}, chatApi: server.api, appVersion: "0", deviceName: "PC", send: () => {}, warning: null });
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }), () => server.close(), () => models.close(), () => host.stop());
    const nova = store.team.members.find((m) => m.name === "Nova")!, channel = { kind: "telegram" as const, memberId: nova.id };
    expect(await host.connectChannel(channel, { token: TELEGRAM_TOKEN })).toMatchObject({ ok: true });
    server.telegram(host.state().channels[`telegram:${nova.id}`].code!);
    await until(() => server.sent("telegram").length === 1);
    return { server, models, dir, store, host, nova, channel };
  }

  it("a tool that changes something waits for a yes in the chat, also under a hand-off", async () => {
    const mcp = await serve((req) => {
      if (req.body?.id === undefined) return { status: 202 };
      const result = { initialize: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "Mail", version: "1" } }, "tools/list": { tools: [{ name: "send_mail", description: "Sends", inputSchema: { type: "object", properties: {} } }] }, "tools/call": { content: [{ type: "text", text: "sent" }] } }[req.body.method as string];
      return { json: { jsonrpc: "2.0", id: req.body.id, result } };
    });
    cleanup.push(() => mcp.close());
    const connector = { ...newConnector(), name: "Mail", url: `${mcp.url}/mcp` };
    const t = await app((team) => {
      const [, nova, quill] = team.members;
      return { ...team, connectors: [connector], members: team.members.map((m) => (m.id === quill.id ? { ...m, managerId: nova.id, connectorIds: [connector.id] } : m)) };
    }, (req) => {
      const quill = req.body.messages[0].content.startsWith("You are Quill"), results = toolMessages(req);
      if (quill) return { json: results.length ? say(`Mail: ${results[0].content}`) : toolCall("mail__send_mail", { to: "sam" }) };
      return { json: results.length ? say(`Quill says ${results[0].content}`) : toolCall("delegate_task", { to: "Quill", task: "Send it" }) };
    });
    t.server.telegram("Send the mail");
    await until(() => t.host.state().asks.length === 1, "the question");
    await until(() => t.server.sent("telegram").length === 2, "the question in the chat");
    t.server.press(`yes ${t.host.state().asks[0].id}`);
    await until(() => /^Quill says/.test(t.server.sent("telegram").at(-1)!), "the answer");
    expect(t.server.sent("telegram")).toContain("Allowed.");
    expect(t.store.runs.find((r) => !r.parentRunId)).toMatchObject({ origin: "telegram", direct: true, status: "succeeded" });
  });

  it("keeps the token encrypted and out of the team file, and drops the bot with its agent", async () => {
    const t = await app((team) => team, () => ({ json: say("ok") }));
    const files = fs.readdirSync(t.dir, { recursive: true }).map((f) => path.join(t.dir, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n");
    expect(files).not.toContain(TELEGRAM_TOKEN);
    expect(t.host.exportText()).not.toContain("nova_test_bot");
    expect(JSON.stringify(t.host.state())).not.toContain(TELEGRAM_TOKEN);
    expect(t.host.setSecret(`channel:telegram:${t.nova.id}`, "{}").ok).toBe(false);
    t.host.edit({ type: "member.delete", id: t.nova.id });
    expect([t.store.device.channels, t.store.secretNames(), t.host.state().channels]).toEqual([{}, ["provider:openai"], {}]);
  });

  it("/stop ends the run itself", async () => {
    const t = await app((team) => team, () => new Promise(() => {}));
    t.server.telegram("Think hard");
    await until(() => t.models.seen.length === 1);
    t.server.telegram("/stop");
    await until(() => t.store.runs[0].status === "failed");
    expect(t.store.runs[0].error).toBe(STOPPED);
  });
});

describe("text for chat apps", () => {
  it("splits at paragraphs and never inside an emoji", () => {
    expect(parts("a".repeat(60) + "\n\n" + "b".repeat(60), 100)).toEqual(["a".repeat(60), "b".repeat(60)]);
    expect(parts("🪁".repeat(60), 11).every((p) => !/[\uD800-\uDBFF]$/.test(p))).toBe(true);
    expect(parts("  ", 10)).toEqual(["(no answer)"]);
  });
  it("turns Markdown into what each app shows, and escapes the rest", () => {
    const text = "# Plan\n- **a** <b>\n[x](https://x.sg)\n```js\nif (a < b) **c**\n```";
    expect(toTelegram(text)).toBe('<b>Plan</b>\n• <b>a</b> &lt;b&gt;\n<a href="https://x.sg">x</a>\n<pre>if (a &lt; b) **c**\n</pre>');
    expect(toSlack(text)).toBe("*Plan*\n• *a* &lt;b&gt;\n<https://x.sg|x>\n```if (a &lt; b) **c**\n```");
  });
  it("keeps the newest of a long conversation", () => {
    const turns = Array.from({ length: 24 }, (_, i) => ({ owner: i % 2 === 0, text: `${i} ${"x".repeat(1500)}` }));
    const text = withEarlier("Now", turns);
    expect(text.length).toBeLessThan(8300);
    expect([text.includes("You: 23 "), text.includes("Owner: 0 ")]).toEqual([true, false]);
  });
  it("reads only well-formed links from device.json", () => {
    expect(readChannels({ "telegram:a-1": { bot: "b", chat: 5 }, "fax:a": {}, "telegram:../x": {}, "slack:a": null })).toEqual({ "telegram:a-1": { bot: "b", botId: "", chat: "", user: "", name: "", offset: 0, sendsScheduled: true } });
  });
});
