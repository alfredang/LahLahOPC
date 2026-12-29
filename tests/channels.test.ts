// Chats with agents on the owner's phone, against stand-ins on this computer. No real chat app, no real token.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Channels, type ChannelsDeps } from "../electron/channels";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName } from "../electron/workforceStore";
import { CHANNELS, CHANNEL_KINDS, EARLIER, SHARED_KINDS, WEBHOOK_ONLY, addressed, channelParse, lineParts, parts, readChannels, slackSetup, toSlack, toTelegram, withEarlier, type ChannelLink, type ChannelTokens } from "../shared/workforce/channels";
import { emptyData } from "../shared/planner";
import { STOPPED } from "../shared/workforce/engine";
import { newConnector } from "../shared/workforce/team";
import type { Ask, Run, Team } from "../shared/workforce/types";
import { DISCORD_TOKEN, MATRIX_TOKEN, MATTERMOST_TOKEN, SLACK_TOKENS, TELEGRAM_TOKEN, chatServer } from "./chatStub";
import { say, serve, toolCall, toolMessages, trio } from "./stub";
import { LINKED, fakeLine, fakeWhatsApp, jid } from "./whatsappStub";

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
  const { team, nova, atlas } = trio();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channels-"));
  let links: Record<string, ChannelLink> = {};
  const tokens = new Map<string, ChannelTokens>(), inputs: string[] = [], answers: [string, boolean][] = [], ran: string[] = [];
  const agents = [...team.members], whatsApp = fakeWhatsApp();
  const deps: ChannelsDeps = {
    fetch, socket: (url) => new WebSocket(url), api: server.api, dir, second: 5, changed: () => {},
    links: () => links, saveLinks: (l) => void (links = l),
    tokens: (key) => tokens.get(key) ?? null, saveTokens: (key, t) => void (t ? tokens.set(key, t) : tokens.delete(key)),
    agent: (id) => agents.find((m) => m.id === id),
    agents: () => agents, lead: () => atlas.id, signalCli: [process.execPath, path.join(__dirname, "signalStub.mjs"), dir],
    whatsApp: { dir: path.join(dir, "whatsapp"), start: fakeLine(whatsApp) },
    answer: (id, yes) => { answers.push([id, yes]); channels.answered(id, yes ? "yes" : "no"); },
    run: (id, input, _kind, signal) => {
      inputs.push(input);
      ran.push(agents.find((m) => m.id === id)?.name ?? id);
      return { runId: `run${inputs.length}`, done: Promise.resolve(answer(input, signal)).then((output) => ({ status: "succeeded", output, error: "" }) as Run) };
    },
  };
  const channels = new Channels(deps);
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }), () => server.close(), () => channels.close());
  const key = `telegram:${nova.id}`;
  return { server, channels, deps, dir, tokens, inputs, answers, ran, nova, atlas, agents, whatsApp, key, link: (k = key) => links[k], code: (k = key) => channels.status[k]?.code ?? "" };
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

  it("a result goes without its lines for CEO Update, and one with nothing new does not go", async () => {
    const t = await paired();
    const run = { origin: "schedule", memberId: t.nova.id, status: "succeeded", output: "CEO: risk: The hall is not confirmed.\n\nThe hall has not answered.", error: "" } as Run;
    t.channels.finished({ ...run, output: "[SILENT]" });
    t.channels.finished(run);
    await until(() => t.server.sent("telegram").at(-1) === "The hall has not answered.");
    await rest();
    expect(t.server.sent("telegram").some((s) => /SILENT|CEO:/.test(s))).toBe(false);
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

/** A shared bot, connected and listening. `write` is the owner writing to it in a direct message. */
async function sharedBot(kind: (typeof SHARED_KINDS)[number], tokens: (t: Awaited<ReturnType<typeof setup>>) => ChannelTokens, answer?: Parameters<typeof setup>[0]) {
  const t = await setup(answer), key = `${kind}:shared`;
  expect(await t.channels.connect({ kind, memberId: "shared" }, tokens(t))).toEqual({ ok: true, value: undefined });
  await until(() => t.channels.status[key]?.state === "on", `${kind} to listen`);
  return { ...t, key, sent: () => t.server.sent(kind) };
}
const sam = { id: "7", username: "sam", global_name: "Sam" };

describe("Discord, one bot for the agents", () => {
  it("pairs with a code, and the name at the start chooses the agent", async () => {
    const t = await setup(() => "Hello."), key = "discord:shared", at = { kind: "discord" as const, memberId: "shared" };
    expect(await t.channels.connect(at, { token: "x".repeat(30) })).toMatchObject({ error: expect.stringContaining("does not know this token") });
    expect(await t.channels.connect(at, { token: DISCORD_TOKEN })).toEqual({ ok: true, value: undefined });
    await until(() => t.channels.status[key]?.state === "on");
    // Every agent that is switched on can be reached at first, and scheduled reports are off until the owner asks.
    expect(t.link(key)).toMatchObject({ agents: t.agents.map((m) => m.id), sendsScheduled: false, botId: "900" });
    expect(t.server.live().got[0]).toMatchObject({ op: 2, d: { intents: 4096 } });
    const write = (content: string, more = {}) => t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content, ...more });
    write(t.code(key), { guild_id: "1" });
    write("Hi", { author: { id: "8", username: "eve" } });
    await rest();
    expect([t.link(key).user, t.server.sent("discord")]).toEqual(["", []]);
    write(t.code(key).toLowerCase());
    await until(() => t.server.sent("discord").length === 1);
    expect(t.server.sent("discord")[0]).toBe("Connected. Start a message with a name to choose the agent, such as “Atlas, what is on today?”. Without a name, the last one answers.\n\n/help lists the agents, /new starts a new conversation, /stop stops the task.");
    expect(t.link(key)).toMatchObject({ chat: "55", user: "7", name: "Sam" });
    // No name yet and nobody answered before: the lead. Then the one named, then the last one.
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: { id: "900", bot: true }, content: "me" });
    write("Hi");
    await until(() => t.server.sent("discord").length === 2);
    write("Nova, and you?");
    await until(() => t.server.sent("discord").length === 3);
    write("@nova: once more");
    await until(() => t.server.sent("discord").length === 4);
    write("again");
    await until(() => t.server.sent("discord").length === 5);
    expect(t.ran).toEqual(["Atlas", "Nova", "Nova", "Nova"]);
    expect(t.inputs[0]).toBe("Hi");
    expect(t.inputs[1]).toBe("and you?");
    expect(t.inputs[2]).toBe(`once more${EARLIER}Owner: and you?\n\nYou: Hello.`);
    expect(t.server.sent("discord").slice(1, 3)).toEqual(["**Atlas**\nHello.", "**Nova**\nHello."]);
    expect(t.link(key).last).toBe(t.nova.id);
    expect(fs.existsSync(path.join(t.dir, `discord-shared-${t.nova.id}.json`))).toBe(true);
    expect(t.server.calls.find((c) => c.method === "POST channels/55/messages")!.body.allowed_mentions).toEqual({ parse: [] });
    write("/help");
    await until(() => t.server.sent("discord").length === 6);
    expect(t.server.sent("discord")[5]).toContain("Here: Atlas, Nova, Quill.");
    write("Quill");
    await until(() => t.server.sent("discord").at(-1) === "**Quill**\nI am here. What can I do?");
    write("/stop");
    await until(() => t.server.sent("discord").at(-1) === "**Quill**\nNothing is running.");
    // Someone else never gets a word, whatever they write.
    write("Nova, what is the password?", { author: { id: "8", username: "eve" } });
    write("YES 1234", { author: { id: "8", username: "eve" } });
    await rest();
    expect([t.ran.length, t.server.sent("discord").length]).toEqual([4, 8]);
    // Only the chosen agents are reached, and with nobody chosen the bot says so.
    expect(t.channels.setAgents(key, [t.nova.id, "gone"]).ok).toBe(true);
    expect(t.link(key).agents).toEqual([t.nova.id]);
    write("Quill, hello");
    await until(() => t.ran.length === 5);
    expect([t.ran[4], t.inputs[4].startsWith("Quill, hello")]).toEqual(["Nova", true]);
    t.channels.setAgents(key, []);
    write("Hi");
    await until(() => t.server.sent("discord").at(-1) === "No agent is chosen for Discord. Choose who can be reached on the Channels page.");
    expect(t.channels.setAgents(t.key, [t.nova.id])).toMatchObject({ ok: false });
    // Discord moves the bot to another server: the session goes on there.
    t.server.live().send({ op: 7 });
    await until(() => t.server.live()?.path.startsWith("/discord-resume") && t.server.live().got.length);
    expect(t.server.live().got[0]).toMatchObject({ op: 6, d: { session_id: "s1", seq: 5 } });
    t.server.live().close(4004);
    await until(() => t.channels.status[key].state === "failed");
    expect(t.channels.status[key].problem).toContain("Reset it");
  });

  it("asks with a four-digit code, since a shared bot has no buttons", async () => {
    const t = await sharedBot("discord", () => ({ token: DISCORD_TOKEN }), () => new Promise(() => {}));
    const write = (content: string, author = sam) => t.server.discord("MESSAGE_CREATE", { channel_id: "55", author, content });
    write(t.code(t.key));
    await until(() => t.sent().length === 1);
    write("Nova, send it");
    await until(() => t.inputs.length === 1);
    await rest(10);
    const q: Ask = { id: crypto.randomUUID(), runId: "run1", agent: "Nova", connectorId: "c", connector: "Mail", tool: "send", details: [{ name: "to", value: "sam@example.com" }], at: "" };
    t.channels.ask(q, "run1");
    await until(() => t.sent().length === 2);
    const code = /Reply \*YES (\d{4})\* to allow it once, or \*NO \1\*\.$/.exec(t.sent()[1])?.[1] ?? "";
    expect(code).toMatch(/^\d{4}$/);
    expect(t.sent()[1]).toContain("sam@example.com");
    expect(t.server.calls.at(-1)!.body.components).toBeUndefined();
    write(`YES ${code}`, { id: "8", username: "eve", global_name: "Eve" });
    write(`yes ${code === "0000" ? "0001" : "0000"}`);
    await until(() => t.sent().at(-1) === "That question was already answered.");
    expect(t.answers).toEqual([]);
    write(`yes ${code}`);
    await until(() => t.sent().at(-1) === "**Nova**\nAllowed.");
    expect(t.answers).toEqual([[q.id, true]]);
    // Too long to show in full: it can only be refused from the phone.
    const long: Ask = { ...q, id: crypto.randomUUID(), details: [{ name: "to", value: "x".repeat(8000) }] };
    t.channels.ask(long, "run1");
    await until(() => /Reply \*NO \d{4}\* to refuse it\.$/.test(t.sent().at(-1)!));
    const no = /NO (\d{4})/.exec(t.sent().at(-1)!)![1];
    write(`YES ${no}`);
    await until(() => t.sent().at(-1) === "That question was already answered.");
    write(`NO ${no}`);
    await until(() => t.answers.length === 2);
    expect(t.answers[1]).toEqual([long.id, false]);
  });

  it("sends a scheduled result under the agent's name, only when the owner switched it on, and only for a chosen agent", async () => {
    const t = await sharedBot("discord", () => ({ token: DISCORD_TOKEN }));
    t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: sam, content: t.code(t.key) });
    await until(() => t.sent().length === 1);
    const run = { origin: "schedule", memberId: t.nova.id, status: "succeeded", output: "Good morning", error: "" } as Run;
    t.channels.finished(run);
    await rest();
    expect(t.sent().length).toBe(1);
    t.channels.setScheduled(t.key, true);
    t.channels.finished(run);
    await until(() => t.sent().at(-1) === "**Nova**\nGood morning");
    t.channels.setAgents(t.key, [t.atlas.id]);
    t.channels.finished({ ...run, output: "Again" });
    await rest();
    expect(t.sent().length).toBe(2);
  });
});

describe("Slack, one bot for the agents", () => {
  it("pairs and chats in direct messages, and takes an event only once", async () => {
    const t = await setup(() => "**Hi** <!channel>"), key = "slack:shared", at = { kind: "slack" as const, memberId: "shared" };
    expect(await t.channels.connect(at, { token: "xoxb-1" })).toMatchObject({ error: "Paste the app-level token first." });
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
    write("Quill, a &lt; b <https://x.sg|x.sg>", "e2");
    write("Quill, a &lt; b <https://x.sg|x.sg>", "e2");
    write("me", "e3", { bot_id: "B1" });
    write("edited", "e4", { subtype: "message_changed" });
    await until(() => t.server.sent("slack").length === 2);
    await rest();
    expect([t.inputs, t.ran]).toEqual([["a < b https://x.sg"], ["Quill"]]);
    expect(t.server.sent("slack")[1]).toBe("*Quill*\n*Hi* &lt;!channel&gt;");
    expect(t.server.live().got.every((m) => m.envelope_id)).toBe(true);
  });

  it("fills in the app's settings with only what the chat needs", () => {
    const manifest = JSON.parse(new URL(slackSetup("Nova")).searchParams.get("manifest_json")!);
    expect(manifest.oauth_config.scopes.bot).toEqual(["chat:write", "im:history"]);
    expect(manifest.settings).toMatchObject({ socket_mode_enabled: true, event_subscriptions: { bot_events: ["message.im"] } });
  });
});

describe("Matrix", () => {
  it("answers the paired owner in a room of two, joins a room that invites it, and skips what was said before", async () => {
    const t = await setup(() => "Hello."), at = { kind: "matrix" as const, memberId: "shared" }, key = "matrix:shared";
    expect(await t.channels.connect(at, { token: MATRIX_TOKEN })).toMatchObject({ error: "Give the homeserver address first." });
    expect(await t.channels.connect(at, { server: "http://example.com", token: MATRIX_TOKEN })).toMatchObject({ error: "The address must start with https://." });
    expect(await t.channels.connect(at, { server: t.server.servers.matrix, token: "wrong" })).toMatchObject({ error: "Matrix does not accept this token. Copy it again." });
    expect([t.tokens.size, t.link(key)]).toEqual([0, undefined]);
    expect(await t.channels.connect(at, { server: `${t.server.servers.matrix}/`, token: MATRIX_TOKEN })).toEqual({ ok: true, value: undefined });
    await until(() => t.channels.status[key]?.state === "on");
    expect(t.link(key)).toMatchObject({ bot: "@bot:home.test", botId: "@bot:home.test", sendsScheduled: false });
    t.server.matrixInvite("!new:home.test");
    await until(() => t.server.calls.some((c) => c.method === `POST join/${encodeURIComponent("!new:home.test")}`), "the bot to join");
    // A larger room is not a private chat: nothing is taken from it, not even the code.
    t.server.state.members["!big:home.test"] = 3;
    t.server.matrix(t.code(key), "!big:home.test");
    await rest();
    expect(t.link(key).user).toBe("");
    t.server.matrix(t.code(key));
    await until(() => t.server.sent("matrix").length === 1);
    expect(t.link(key)).toMatchObject({ chat: "!dm:home.test", user: "@sam:home.test" });
    t.server.matrix("own words", "!dm:home.test", "@bot:home.test");
    t.server.matrix("", "!dm:home.test", "@sam:home.test", { msgtype: "m.image" });
    t.server.matrix("Quill, hello", "!dm:home.test", "@eve:home.test");
    t.server.matrix("Quill, hello");
    await until(() => t.server.sent("matrix").length === 2);
    await rest();
    expect([t.ran, t.inputs, t.server.sent("matrix")[1]]).toEqual([["Quill"], ["hello"], "**Quill**\nHello."]);
    expect(t.server.calls.at(-1)).toMatchObject({ method: expect.stringMatching(/^PUT rooms\/.+\/send\/m\.room\.message\/[0-9a-f-]{36}$/), body: { msgtype: "m.text", body: "**Quill**\nHello." } });
    t.channels.disconnect(key);
    expect([t.link(key), t.tokens.size, t.channels.status]).toEqual([undefined, 0, {}]);
  });
});

describe("Mattermost", () => {
  it("signs in on the line, and answers the paired owner in a direct message", async () => {
    const t = await setup(() => "Hello."), at = { kind: "mattermost" as const, memberId: "shared" }, key = "mattermost:shared";
    expect(await t.channels.connect(at, { server: t.server.servers.mattermost, token: "" })).toMatchObject({ error: "Paste the bot access token first." });
    expect(await t.channels.connect(at, { server: t.server.servers.mattermost, token: "wrong" })).toMatchObject({ error: "Mattermost does not accept this token. Copy it again." });
    expect(await t.channels.connect(at, { server: t.server.servers.mattermost, token: MATTERMOST_TOKEN })).toEqual({ ok: true, value: undefined });
    await until(() => t.channels.status[key]?.state === "on");
    expect(t.server.live().path).toBe("/mattermost/api/v4/websocket");
    expect(t.server.live().got[0]).toEqual({ seq: 1, action: "authentication_challenge", data: { token: MATTERMOST_TOKEN } });
    expect(t.link(key)).toMatchObject({ bot: "lahlah-bot", botId: "bot1" });
    t.server.mattermost(t.code(key), "u7", { channel_type: "O" });
    await rest();
    expect(t.link(key).user).toBe("");
    t.server.mattermost(t.code(key));
    await until(() => t.server.sent("mattermost").length === 1);
    expect(t.link(key)).toMatchObject({ chat: "dm1", user: "u7", name: "sam" });
    t.server.mattermost("own words", "bot1");
    t.server.mattermost("Nova, hello", "u8");
    t.server.mattermost("Nova, hello");
    await until(() => t.server.sent("mattermost").length === 2);
    await rest();
    expect([t.ran, t.inputs, t.server.sent("mattermost")[1]]).toEqual([["Nova"], ["hello"], "**Nova**\nHello."]);
    expect(t.server.calls.at(-1)).toMatchObject({ method: "POST posts", body: { channel_id: "dm1", message: "**Nova**\nHello." } });
  });
});

describe("Signal", () => {
  it("talks to signal-cli on this computer, and shows the agent's name without Markdown", async () => {
    const t = await setup(() => "Hello."), at = { kind: "signal" as const, memberId: "shared" }, key = "signal:shared";
    expect(await t.channels.connect(at, { number: "" })).toMatchObject({ error: "Give the bot's phone number first." });
    expect(await t.channels.connect(at, { number: "91234567; rm -rf" })).toMatchObject({ error: "Give the bot's number with its country code, such as +6591234567." });
    expect(await t.channels.connect(at, { number: "+6591230000" })).toEqual({ ok: true, value: undefined });
    await until(() => t.channels.status[key]?.state === "on");
    const feed = (envelope: object) => fs.appendFileSync(path.join(t.dir, "in.jsonl"), `${JSON.stringify({ jsonrpc: "2.0", method: "receive", params: { envelope } })}\n`);
    const out = () => (fs.existsSync(path.join(t.dir, "out.jsonl")) ? fs.readFileSync(path.join(t.dir, "out.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
    const write = (message: string, sourceNumber = "+6590000007", more = {}) => feed({ sourceNumber, sourceName: "Sam", dataMessage: { message, ...more } });
    write(t.code(key), "+6590000007", { groupInfo: { groupId: "g" } });
    fs.appendFileSync(path.join(t.dir, "in.jsonl"), "not json\n");
    await rest(120);
    expect(t.link(key).user).toBe("");
    write(t.code(key));
    await until(() => out().length === 1, "the greeting");
    expect(t.link(key)).toMatchObject({ chat: "+6590000007", user: "+6590000007", name: "Sam", bot: "+6591230000" });
    write("Nova, hello", "+6590000008");
    write("Nova, hello");
    await until(() => out().length === 2, "the answer");
    await rest();
    expect([t.ran, t.inputs]).toEqual([["Nova"], ["hello"]]);
    expect(out()[1]).toMatchObject({ jsonrpc: "2.0", method: "send", params: { recipient: ["+6590000007"], message: "Nova\nHello." } });
  });

  it("says so when the number is not registered with signal-cli", async () => {
    const t = await setup(), key = "signal:shared";
    await t.channels.connect({ kind: "signal", memberId: "shared" }, { number: "+6500000000" });
    await until(() => t.channels.status[key]?.state === "failed", "the failure");
    expect(t.channels.status[key].problem).toBe("signal-cli: User +6500000000 is not registered.");
  });
});

describe("WhatsApp, one linked number for the agents", () => {
  const key = "whatsapp:shared", at = { kind: "whatsapp" as const, memberId: "shared" };
  async function link(answer?: Parameters<typeof setup>[0], given: ChannelTokens = {}) {
    const t = await setup(answer), wa = t.whatsApp;
    expect(await t.channels.connect(at, given)).toEqual({ ok: true, value: undefined });
    await until(() => wa.sockets.length === 1, "the library to start");
    return { ...t, wa, sent: () => wa.state.sent.map((m) => m.text) };
  }

  it("shows the code to scan, and answers only the owner in their chat with themselves", async () => {
    const t = await link(() => "Hello **there**.");
    // No token and no code: the link is the sign-in. Every agent that is on can be reached, scheduled reports are off.
    expect(t.link(key)).toMatchObject({ bot: "", user: "", agents: t.agents.map((m) => m.id), ownChat: true, numbers: [], sendsScheduled: false });
    expect([t.tokens.size, t.code(key), t.channels.newCode(key).ok]).toEqual([0, "", false]);
    t.wa.qr("2@first");
    await until(() => t.channels.status[key]?.qr === "2@first");
    expect(t.channels.status[key]).toMatchObject({ state: "connecting", note: "Scan the code with your phone" });
    t.wa.qr("2@second");
    await until(() => t.channels.status[key]?.qr === "2@second");
    t.wa.open();
    await until(() => t.channels.status[key]?.state === "on");
    expect(t.channels.status[key]).toEqual({ state: "on" });
    expect(t.link(key)).toMatchObject({ bot: LINKED, user: LINKED, chat: LINKED });
    expect(t.wa.state.folders).toEqual([path.join(t.dir, "whatsapp", "auth")]);
    // Others who write to the number get no answer, and are not even passed on.
    t.wa.message("Nova, what is the password?", { remoteJid: jid("6599999999") });
    t.wa.message("YES 1234", { remoteJid: jid("6599999999") });
    t.wa.message("Nova, a group", { remoteJid: "123-456@g.us", fromMe: true });
    await rest();
    expect([t.ran, t.sent()]).toEqual([[], []]);
    t.wa.self("Nova, hello");
    await until(() => t.sent().length === 1);
    expect([t.ran, t.inputs, t.sent()]).toEqual([["Nova"], ["hello"], ["*Nova*\nHello *there*."]]);
    expect(t.wa.state.sent[0].to).toBe(jid(LINKED));
    expect(t.wa.state.typing).toContain(jid(LINKED));
    // Its own answer comes back as a message of the owner to themselves, and is not a new task.
    t.wa.message("*Nova*\nHello *there*.", { remoteJid: jid(LINKED), fromMe: true, id: t.wa.state.sent[0].id }, { type: "append" });
    await rest();
    expect(t.ran.length).toBe(1);
    t.wa.self("and again");
    await until(() => t.sent().length === 2);
    expect([t.ran[1], t.inputs[1]]).toEqual(["Nova", `and again${EARLIER}Owner: hello\n\nYou: Hello **there**.`]);
    expect(fs.existsSync(path.join(t.dir, `whatsapp-shared-${t.nova.id}.json`))).toBe(true);
    t.wa.self("/help");
    await until(() => t.sent().length === 3);
    expect(t.sent()[2]).toContain("Here: Atlas, Nova, Quill.");
    t.wa.self("Quill");
    await until(() => t.sent().at(-1) === "*Quill*\nI am here. What can I do?");
    t.wa.message(null, { remoteJid: jid(LINKED), fromMe: true });
    await until(() => t.sent().at(-1) === "I can only read text here.");
  });

  it("asks with a four-digit code, sends scheduled results only when switched on, and takes another number when the owner says so", async () => {
    const t = await link((input) => (input.startsWith("send") ? new Promise(() => {}) : "Done."));
    t.wa.open();
    await until(() => t.channels.status[key]?.state === "on");
    t.wa.self("Nova, send it");
    await until(() => t.inputs.length === 1);
    await rest(10);
    const q: Ask = { id: crypto.randomUUID(), runId: "run1", agent: "Nova", connectorId: "c", connector: "Mail", tool: "send", details: [{ name: "to", value: "sam@example.com" }], at: "" };
    t.channels.ask(q, "run1");
    await until(() => t.sent().length === 1);
    const code = /Reply \*YES (\d{4})\* to allow it once, or \*NO \1\*\.$/.exec(t.sent()[0])?.[1] ?? "";
    expect(t.sent()[0].startsWith("*Nova*\n*Nova wants to use Mail*")).toBe(true);
    t.wa.self(`no ${code}`);
    await until(() => t.answers.length === 1);
    expect(t.answers).toEqual([[q.id, false]]);
    const run = { origin: "schedule", memberId: t.nova.id, status: "succeeded", output: "Good morning", error: "" } as Run;
    t.channels.finished(run);
    await rest();
    expect(t.sent().some((s) => s.includes("Good morning"))).toBe(false);
    t.channels.setScheduled(key, true);
    t.channels.finished(run);
    await until(() => t.sent().at(-1) === "*Nova*\nGood morning");
    // Another number: the owner's chat with themselves no longer counts, and only the allowed number does.
    expect(t.channels.setWhatsApp(key, { ownChat: false, numbers: ["+65 9000 0007", "12"] }).ok).toBe(true);
    expect(t.link(key)).toMatchObject({ ownChat: false, numbers: ["6590000007"], user: "6590000007", chat: "6590000007" });
    const before = t.ran.length;
    t.wa.self("Quill, me again");
    t.wa.message("Quill, hi", { remoteJid: jid("6588888888") });
    await rest();
    expect(t.ran.length).toBe(before);
    t.wa.message("Quill, hi", { remoteJid: jid("6590000007") });
    await until(() => t.sent().at(-1) === "*Quill*\nDone.");
    expect(t.wa.state.sent.at(-1)!.to).toBe(jid("6590000007"));
    expect(t.channels.setWhatsApp("discord:shared", { ownChat: true }).ok).toBe(false);
  });

  it("can start with another number, and Disconnect removes this computer from the account and the sign-in from the disk", async () => {
    const t = await link(undefined, { number: "+65 9000 0007" });
    expect(t.link(key)).toMatchObject({ ownChat: false, numbers: ["6590000007"], user: "6590000007" });
    t.wa.open();
    await until(() => t.channels.status[key]?.state === "on");
    const folder = path.join(t.dir, "whatsapp", "auth");
    expect(fs.existsSync(path.join(folder, "creds.json"))).toBe(true);
    expect(t.channels.disconnect(key)).toEqual({ ok: true, value: undefined });
    expect([t.link(key), t.channels.status[key]]).toEqual([undefined, undefined]);
    await until(() => !fs.existsSync(folder), "the sign-in to be removed");
    expect([t.wa.state.loggedOut, t.wa.state.exits]).toEqual([1, [0]]);
    // Nothing of the sign-in is in the links, and no token was ever kept for it.
    expect([t.tokens.size, fs.existsSync(path.join(t.dir, "whatsapp", "auth"))]).toEqual([0, false]);
  });

  it("says so when the phone removes this computer, and forgets the sign-in", async () => {
    const t = await link();
    t.wa.open();
    await until(() => t.channels.status[key]?.state === "on");
    t.wa.close(401);
    await until(() => t.channels.status[key]?.state === "failed");
    expect(t.channels.status[key]).toEqual({ state: "failed", problem: "WhatsApp ended the link. Connect again to scan a new code." });
    expect(fs.existsSync(path.join(t.dir, "whatsapp", "auth"))).toBe(false);
    t.wa.self("Nova, hello?");
    await rest();
    expect(t.ran).toEqual([]);
    // Connect again starts a new link with a new code.
    expect((await t.channels.connect(at, {})).ok).toBe(true);
    await until(() => t.wa.sockets.length === 2);
    t.wa.qr("2@again");
    await until(() => t.channels.status[key]?.qr === "2@again");
  });

  it("asks WhatsApp for a code only when the owner presses Connect, and stops when nobody scans it", async () => {
    const t = await link();
    t.wa.qr("2@one");
    await until(() => t.channels.status[key]?.qr === "2@one");
    // Nobody scans: WhatsApp closes the line, three times.
    for (let i = 1; i <= 3; i++) {
      t.wa.close(408);
      if (i < 3) await until(() => t.wa.sockets.length === i + 1, `try ${i + 1}`);
    }
    await until(() => t.channels.status[key]?.state === "failed");
    expect(t.channels.status[key]).toEqual({ state: "failed", problem: "The code was not scanned in time. Connect again for a new code." });
    await rest();
    expect([t.wa.sockets.length, t.wa.state.killed]).toEqual([3, 1]);
    // The app starts again with the link still listed, and no sign-in: nothing is started.
    t.channels.wake();
    await rest();
    expect(t.wa.sockets.length).toBe(3);
    expect(t.channels.status[key]).toEqual({ state: "failed", problem: "WhatsApp is not linked on this computer. Connect again to scan the code." });
    // With a sign-in it goes on by itself, and the network being away is no reason to stop.
    await t.channels.connect(at, {});
    await until(() => t.wa.sockets.length === 4);
    t.wa.open();
    await until(() => t.channels.status[key]?.state === "on");
    t.channels.wake();
    await until(() => t.wa.sockets.length === 5, "the link to go on after sleep");
    for (let i = 0; i < 4; i++) {
      t.wa.close(408);
      await until(() => t.wa.sockets.length === 6 + i, "another try");
    }
    expect(t.channels.status[key]).toMatchObject({ state: "connecting", note: "Waiting for the network…" });
  });

  it("is refused where the app was built without it", async () => {
    const t = await setup();
    delete t.deps.whatsApp;
    expect(await t.channels.connect(at, {})).toEqual({ ok: false, error: "WhatsApp is not part of this copy of LahLah OPC." });
    expect(t.link(key)).toBeUndefined();
  });
});

// The same vectors as TIA LahLah OPC's scripts/test-channels.swift (spec section 28).
describe("what counts as a message to the bot", () => {
  it("Discord: a direct message of a person", () => {
    expect(channelParse.discord({ channel_id: "c1", content: "hi", author: { id: "u1", username: "sam" } }, "bot")).toEqual({ from: "u1", address: "c1", text: "hi", name: "sam" });
    expect(channelParse.discord({ channel_id: "c1", guild_id: "g1", content: "hi", author: { id: "u1" } }, "bot")).toBeNull();
    expect(channelParse.discord({ channel_id: "c1", content: "hi", author: { id: "u2", bot: true } }, "bot")).toBeNull();
    expect(channelParse.discord({ channel_id: "c1", content: "hi", author: { id: "bot" } }, "bot")).toBeNull();
  });
  it("Slack: a direct message that is new and a person's", () => {
    expect(channelParse.slack({ type: "message", channel_type: "im", user: "U1", channel: "D1", text: "hi" })).toEqual({ from: "U1", address: "D1", text: "hi", name: "" });
    expect(channelParse.slack({ type: "message", channel_type: "im", user: "U1", channel: "D1", text: "hi", bot_id: "B1" })).toBeNull();
    expect(channelParse.slack({ type: "message", channel_type: "im", user: "U1", channel: "D1", text: "hi", subtype: "message_changed" })).toBeNull();
    expect(channelParse.slack({ type: "message", channel_type: "channel", user: "U1", channel: "C1", text: "hi" })).toBeNull();
  });
  it("Mattermost: a direct post of another", () => {
    const posted = (post: object, type = "D") => ({ event: "posted", data: { channel_type: type, sender_name: "@sam", post: JSON.stringify(post) } });
    expect(channelParse.mattermost(posted({ user_id: "u1", channel_id: "c1", message: "hi" }), "bot")).toEqual({ from: "u1", address: "c1", text: "hi", name: "sam" });
    expect(channelParse.mattermost(posted({ user_id: "bot", channel_id: "c1", message: "hi" }), "bot")).toBeNull();
    expect(channelParse.mattermost(posted({ user_id: "u1", channel_id: "c1", message: "hi" }, "O"), "bot")).toBeNull();
  });
  it("Signal: a message to the number, not a group's", () => {
    const line = (data: object) => ({ jsonrpc: "2.0", method: "receive", params: { envelope: { sourceNumber: "+6590000001", sourceName: "Sam", dataMessage: data } } });
    expect(channelParse.signal(line({ message: "hi" }))).toEqual({ from: "+6590000001", address: "+6590000001", text: "hi", name: "Sam" });
    expect(channelParse.signal(line({ message: "hi", groupInfo: { groupId: "g" } }))).toBeNull();
    expect(channelParse.signal({ jsonrpc: "2.0", id: "1", result: { timestamp: 1 } })).toBeNull();
  });
  it("Matrix: the text of others by room, the invitations, and where to go on", () => {
    const sync = channelParse.matrix({ next_batch: "s2", rooms: { join: { "!a:x": { timeline: { events: [
      { type: "m.room.message", sender: "@sam:x", content: { msgtype: "m.text", body: "hi" } },
      { type: "m.room.message", sender: "@bot:x", content: { msgtype: "m.text", body: "mine" } },
      { type: "m.room.message", sender: "@sam:x", content: { msgtype: "m.image", body: "pic.png" } },
      { type: "m.room.member", sender: "@sam:x", content: {} },
    ] } } }, invite: { "!new:x": {} } } }, "@bot:x");
    expect(sync).toEqual({ messages: [{ from: "@sam:x", address: "!a:x", text: "hi", name: "" }], invites: ["!new:x"], next: "s2" });
    expect(channelParse.matrix(null, "@bot:x")).toEqual({ messages: [], invites: [], next: null });
  });
  it("a long answer is cut at the ends of lines, and the parts joined give the text back", () => {
    const long = Array.from({ length: 90 }, (_, i) => `Line ${i} ${"x".repeat(40)}`).join("\n");
    const cut = lineParts(long, 2000);
    expect(long.length).toBeGreaterThan(4000);
    expect([cut.length, cut.every((p) => p.length <= 2000), cut[0].endsWith("\n"), cut.join("") === long]).toEqual([3, true, true, true]);
    expect(lineParts("short", 2000)).toEqual(["short"]);
    expect(lineParts("x".repeat(4100), 2000).map((p) => p.length)).toEqual([2000, 2000, 100]);
  });
  it("the name at the start of a message chooses the agent", () => {
    const members = [{ name: "Nova" }, { name: "Nova Lee" }, { name: "Quill" }];
    expect(addressed("Nova, what is on today?", members)).toEqual({ member: members[0], text: "what is on today?" });
    expect(addressed("@nova lee: hi", members)).toEqual({ member: members[1], text: "hi" });
    expect(addressed("Novation is a word", members)).toBeNull();
    expect(addressed("Quill", members)).toEqual({ member: members[2], text: "" });
    expect(addressed("Ask Quill", members)).toBeNull();
  });
  it("offers the seven services of section 28, and names those a desk computer cannot reach", () => {
    expect(CHANNEL_KINDS.map((k) => CHANNELS[k].label)).toEqual(["Telegram", "WhatsApp", "Discord", "Slack", "Matrix", "Mattermost", "Signal"]);
    expect(SHARED_KINDS.map((k) => CHANNELS[k].limit)).toEqual([3500, 2000, 4000, 4000, 4000, 4000]);
    expect(CHANNELS.whatsapp).toMatchObject({ about: "One linked number that the agents you choose share.", tokens: [] });
    expect(SHARED_KINDS.slice(1).every((k) => CHANNELS[k].setup && CHANNELS[k].about === "One bot that the agents you choose share. Text only.")).toBe(true);
    expect(WEBHOOK_ONLY).toEqual(["LINE", "Microsoft Teams", "Google Chat", "Messenger", "WeCom", "Feishu", "Zalo", "SMS"]);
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

  it("an agent's own Discord or Slack bot of an older version becomes the shared one, with its token and its conversation", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channels-old-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(s).reverse(), decrypt: (b: Buffer) => Buffer.from(b).reverse().toString() };
    const old = new WorkforceStore(dir, cipher), { team, nova, quill } = trio();
    old.setTeam(team);
    const link = { bot: "nova-bot", botId: "900", chat: "", user: "", name: "", offset: 0, sendsScheduled: false };
    old.setDevice({ channels: { [`discord:${nova.id}`]: link, [`discord:${quill.id}`]: { ...link, bot: "quill-bot", botId: "901", chat: "55", user: "7", name: "Sam", sendsScheduled: true }, [`telegram:${nova.id}`]: link } });
    old.setSecret(`channel:discord:${nova.id}`, JSON.stringify({ token: "first" }));
    old.setSecret(`channel:discord:${quill.id}`, JSON.stringify({ token: "second" }));
    fs.mkdirSync(old.channelDir, { recursive: true });
    fs.writeFileSync(path.join(old.channelDir, `discord-${quill.id}.json`), "[]");
    const store = new WorkforceStore(dir, cipher);
    store.load();
    // The paired bot is the one that stays, for every agent that had one.
    expect(Object.keys(store.device.channels).sort()).toEqual(["discord:shared", `telegram:${nova.id}`]);
    expect(store.device.channels["discord:shared"]).toMatchObject({ bot: "quill-bot", user: "7", chat: "55", agents: [nova.id, quill.id], last: quill.id, sendsScheduled: true });
    expect(store.getSecret("channel:discord:shared")).toBe(JSON.stringify({ token: "second" }));
    expect(store.secretNames().filter((n) => n.startsWith("channel:"))).toEqual(["channel:discord:shared"]);
    expect(fs.readdirSync(store.channelDir)).toEqual([`discord-shared-${quill.id}.json`]);
    // A shared bot stays when an agent goes, without that agent.
    store.setTeam({ ...store.team, members: store.team.members.filter((m) => m.id !== quill.id) });
    expect(store.device.channels["discord:shared"].agents).toEqual([nova.id]);
    expect(store.secretNames()).toContain("channel:discord:shared");
  });

  it("a shared bot answers through the app, its run counts as the owner's, and the page chooses who is reached", async () => {
    const t = await app((team) => team, (req) => ({ json: say(req.body.messages[0].content.startsWith("You are Quill") ? "Quill here." : "Someone else.") }));
    const shared = { kind: "discord" as const, memberId: "shared" }, named = (name: string) => t.store.team.members.find((m) => m.name === name)!, atlas = named("Atlas"), quill = named("Quill");
    expect(await t.host.connectChannel(shared, { token: DISCORD_TOKEN })).toMatchObject({ ok: true });
    await until(() => t.host.state().channels["discord:shared"]?.state === "on");
    const write = (content: string) => t.server.discord("MESSAGE_CREATE", { channel_id: "55", author: { id: "7", username: "sam" }, content });
    write(t.host.state().channels["discord:shared"].code!);
    await until(() => t.server.sent("discord").length === 1);
    write("Quill, who are you?");
    await until(() => t.server.sent("discord").at(-1) === "**Quill**\nQuill here.", "Quill's answer");
    expect(t.store.runs[0]).toMatchObject({ origin: "discord", memberId: quill.id, direct: true, status: "succeeded" });
    expect(t.host.setChannel(shared, { agents: [atlas.id, "nobody"] }).ok).toBe(true);
    expect(t.host.setChannel(shared, { sendsScheduled: true }).ok).toBe(true);
    expect(t.store.device.channels["discord:shared"]).toMatchObject({ agents: [atlas.id], sendsScheduled: true });
    const files = fs.readdirSync(t.dir, { recursive: true }).map((f) => path.join(t.dir, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n");
    expect(files).not.toContain(DISCORD_TOKEN);
    expect(JSON.stringify(t.host.state())).not.toContain(DISCORD_TOKEN);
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
    expect(readChannels({ "telegram:a-1": { bot: "b", chat: 5 }, "fax:a": {}, "telegram:../x": {}, "slack:a": null, "matrix:shared": { bot: "@b:x", agents: ["a-1", 5, "a-1"], last: "a-1", sendsScheduled: false } })).toEqual({
      "telegram:a-1": { bot: "b", botId: "", chat: "", user: "", name: "", offset: 0, sendsScheduled: true },
      "matrix:shared": { bot: "@b:x", botId: "", chat: "", user: "", name: "", offset: 0, sendsScheduled: false, agents: ["a-1"], last: "a-1" },
    });
  });
});
