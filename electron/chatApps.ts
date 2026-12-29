// The chat apps an agent can be reached on, behind one small interface. Each talks to the app's official
// bot API and nothing else (Signal: to the program signal-cli, which the owner installs and registers; WhatsApp: as a
// linked device through an unofficial library, in a process of its own, see whatsappBridge.ts). A token is part of Telegram's addresses, so no address and no error of the
// network goes into a message.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CHANNELS, channelParse, toSlack, toTelegram, toWhatsApp, type ChannelKind, type ChannelStatus, type ChannelTokens } from "../shared/workforce/channels";

export interface Incoming { chat: string; user: string; name: string; text: string; /** What a pressed button carries. */ button?: string; /** Something else than text, such as a picture. */ other?: boolean; /** WhatsApp: written by the owner of the linked number, in their chat with themselves. */ self?: boolean }
export interface Button { label: string; data: string }
export interface Bot { bot: string; botId: string }
export interface Session {
  signal: AbortSignal; offset: number; up(): void; seen(offset: number): void; take(message: Incoming): void;
  /** WhatsApp: what the page shows while the link is made, and the number that was linked. */
  note?(patch: Partial<ChannelStatus>): void;
  linked?(number: string): void;
}
export interface ChatApp {
  /** The longest text one message holds. */
  limit: number;
  /** Checks the tokens and that this app may listen. */
  check(): Promise<Bot>;
  /** Listens until something ends it, then resolves to be called again. Rejects with a Problem, or with anything when the network is away. */
  listen(session: Session): Promise<void>;
  /** Sends one message and returns its id. */
  send(chat: string, text: string, buttons?: Button[]): Promise<string>;
  /** Takes the buttons off a message that was answered. */
  settle(chat: string, message: string): Promise<unknown>;
  typing?(chat: string): Promise<unknown>;
  /** WhatsApp: who may write to the agents. `own`: the owner, in their chat with themselves. */
  allow?(own: boolean, numbers: string[]): void;
  /** WhatsApp: whether this computer holds a sign-in, so the link can go on without a new code. */
  signedIn?(): boolean;
  /** WhatsApp: ends the link at the service too, and removes the sign-in from this computer. */
  signOut?(): Promise<void>;
}
/** The process that holds the WhatsApp link, as the chat app sees it. */
export interface WhatsAppLine { post(message: object): void; on(listener: (message: any) => void): void; onExit(listener: (lastWords: string) => void): void; kill(): void }
/** What the chat app itself said no to. */
export class Problem extends Error {
  /** `fatal`: trying again is of no use. `wait`: seconds the app asks for. */
  constructor(message: string, readonly more: { fatal?: boolean; wait?: number; code?: number } = {}) {
    super(message);
  }
}
export interface ChatDeps {
  fetch: typeof fetch; socket(url: string): WebSocket;
  /** Other addresses than the real ones, for tests. */
  api?: Partial<Record<ChannelKind, string>>;
  /** The command that starts signal-cli, when it is not `signal-cli`: tests run a stand-in. */
  signalCli?: string[];
  /** WhatsApp: the folder of this computer's sign-in, and what starts the process that holds the link. Tests start a stand-in. */
  whatsApp?: { dir: string; start(folder: string): WhatsAppLine };
  /** Milliseconds in a "second" of waiting: tests are in a hurry. */
  second?: number;
}

const id = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const REQUEST_MS = 30_000;

export function chatApp(kind: ChannelKind, tokens: ChannelTokens, deps: ChatDeps): ChatApp {
  const token = tokens.token ?? "";
  return kind === "telegram" ? telegram(token, deps) : kind === "whatsapp" ? whatsapp(deps) : kind === "discord" ? discord(token, deps) : kind === "slack" ? slack(tokens, deps)
    : kind === "matrix" ? matrix(serverOf(tokens.server), token, deps) : kind === "mattermost" ? mattermost(serverOf(tokens.server), token, deps) : signal(tokens.number ?? "", deps);
}

/** A server's address as the owner typed it, without the last slash, and with https:// when none was given. */
function serverOf(typed = ""): string {
  const address = typed.trim().replace(/\/+$/, "");
  return !address || address.includes("://") ? address : `https://${address}`;
}
/** A server of the owner's own is reached over https only. A stand-in on this computer is the exception, for tests. */
function checkServer(address: string) {
  let url: URL | null = null;
  try {
    url = new URL(address);
  } catch {
    // Said below.
  }
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")))) throw new Problem("The address must start with https://.", { fatal: true });
}
/** One call to a server of the owner's own. A 401 or 403 is final: the token is wrong. */
async function serverCall(service: string, fetch: ChatDeps["fetch"], method: string, address: string, token: string, body?: object, signal = AbortSignal.timeout(REQUEST_MS)): Promise<any> {
  checkServer(address);
  const r = await fetch(address, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body), signal });
  if (r.status === 401 || r.status === 403) throw new Problem(`${service} does not accept this token. Copy it again.`, { fatal: true, code: r.status });
  if (r.status >= 500) throw new Error("No answer.");
  if (!r.ok) throw new Problem(`${service} answered with an error (${r.status}).`, { code: r.status });
  return r.json().catch(() => null);
}

/** One socket from open to close. Resolves when `on` returns true or the signal ends it; rejects when it breaks. */
function socketSession(open: () => WebSocket, signal: AbortSignal, on: (message: any, send: (m: unknown) => void, end: (error: Error) => void) => boolean | void, ended: (code: number) => Error | null = () => null, opened?: (send: (m: unknown) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    const ws = open();
    let over = false;
    const finish = (error?: Error, code = 1000) => {
      if (over) return;
      over = true;
      signal.removeEventListener("abort", stop);
      ws.close(code);
      if (error) reject(error);
      else resolve();
    };
    const stop = () => finish();
    signal.addEventListener("abort", stop);
    const send = (m: unknown) => ws.readyState === 1 && ws.send(JSON.stringify(m));
    if (opened) ws.onopen = () => opened(send);
    ws.onmessage = (e) => {
      if (over) return;
      try {
        // 4000 keeps a Discord session, so that nothing is missed when it goes on.
        if (on(JSON.parse(String(e.data)), send, (error) => finish(error, 4000))) finish(undefined, 4000);
      } catch (error) {
        finish(error as Error, 4000);
      }
    };
    ws.onerror = () => finish(new Error("The connection broke."), 4000);
    ws.onclose = (e) => finish(ended(e.code) ?? new Error("The connection closed."));
  });
}

// ---- Telegram: https://core.telegram.org/bots/api ----
function telegram(token: string, { fetch, api }: ChatDeps): ChatApp {
  // The first look, and the one after a problem, does not wait for a message: it tells whether the line works.
  let wait = 0;
  async function call(method: string, body: object = {}, signal = AbortSignal.timeout(REQUEST_MS)): Promise<any> {
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Problem("This is not a bot token. BotFather gives one like 123456:ABC-DEF….", { fatal: true });
    const r = await fetch(`${api?.telegram ?? "https://api.telegram.org"}/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    const answer: any = await r.json().catch(() => ({}));
    if (answer.ok === true) return answer.result;
    const code = Number(answer.error_code ?? r.status);
    if (code === 401 || code === 404) throw new Problem("Telegram does not know this token. Copy it again from BotFather.", { fatal: true, code });
    if (code === 409) throw new Problem("Another program is listening to this bot. Make a new bot with BotFather for this agent.", { code, wait: 60 });
    // Without a reason from Telegram itself it is the network, or Telegram being down.
    if (code >= 500 || !answer.description) throw new Error("No answer.");
    throw new Problem(`Telegram: ${answer.description}`, { code, wait: answer.parameters?.retry_after });
  }
  return {
    limit: CHANNELS.telegram.limit,
    async check() {
      const me = await call("getMe");
      if ((await call("getWebhookInfo")).url) throw new Problem("Another service receives this bot's messages. Make a new bot with BotFather.");
      // Looks once without taking anything, to see whether another program is listening.
      await call("getUpdates", { timeout: 0, limit: 1 });
      await call("setMyCommands", { commands: [["new", "Start a new conversation"], ["stop", "Stop the task"], ["help", "What I can do"]].map(([command, description]) => ({ command, description })) }).catch(() => {});
      return { bot: id(me.username), botId: id(me.id) };
    },
    async listen({ signal, offset, up, seen, take }) {
      const timeout = wait;
      wait = 0;
      const updates = await call("getUpdates", { offset, timeout, allowed_updates: ["message", "callback_query"] }, AbortSignal.any([signal, AbortSignal.timeout(75_000)]));
      wait = 50;
      up();
      for (const u of updates) {
        if (signal.aborted) return;
        // Taken before it is handled, so a crash never does the same task twice.
        seen(u.update_id + 1);
        const press = u.callback_query, m = press ? press.message : u.message, from = press ? press.from : m?.from;
        // Groups are never answered: others could read along or write.
        if (m?.chat?.type !== "private" || !from) continue;
        if (press) void call("answerCallbackQuery", { callback_query_id: press.id }).catch(() => {});
        const text = m.text ?? "";
        take({ chat: id(m.chat.id), user: id(from.id), name: id(from.first_name), text, ...(press ? { button: id(press.data) } : { other: !text }) });
      }
    },
    async send(chat, text, buttons) {
      const body = { chat_id: chat, link_preview_options: { is_disabled: true }, ...(buttons ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.label, callback_data: b.data }))] } } : {}) };
      try {
        return id((await call("sendMessage", { ...body, text: toTelegram(text), parse_mode: "HTML" })).message_id);
      } catch (e) {
        if (!(e instanceof Problem) || e.more.code !== 400) throw e;
        // Formatting Telegram will not take: the same words without it.
        return id((await call("sendMessage", { ...body, text })).message_id);
      }
    },
    settle: (chat, message) => call("editMessageReplyMarkup", { chat_id: chat, message_id: Number(message) }),
    typing: (chat) => call("sendChatAction", { chat_id: chat, action: "typing" }),
  };
}

// ---- Discord: https://docs.discord.com/developers ----
const DIRECT_MESSAGES = 1 << 12;
function discord(token: string, { fetch, socket, api }: ChatDeps): ChatApp {
  // To go on where the last socket ended, with what was sent in between.
  let resume: { session: string; url: string } | null = null, seq: number | null = null, me = "";
  async function call(method: string, path: string, body?: object): Promise<any> {
    if (!/^[\w.-]{20,}$/.test(token)) throw new Problem("This is not a bot token. Copy it from the Bot page of your app on Discord.", { fatal: true });
    const r = await fetch(`${api?.discord ?? "https://discord.com/api/v10"}${path}`, { method, headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json", "User-Agent": "DiscordBot (https://www.tertiaryinfotech.com, 1)" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_MS) });
    const answer: any = await r.json().catch(() => ({}));
    if (r.ok) return answer;
    if (r.status === 401) throw new Problem("Discord does not know this token. Reset it on the Bot page of your app, and copy the new one.", { fatal: true, code: 401 });
    if (r.status >= 500 || !answer.message) throw new Error("No answer.");
    throw new Problem(`Discord: ${answer.message}`, { code: r.status, wait: answer.retry_after });
  }
  return {
    limit: CHANNELS.discord.limit,
    async check() {
      const user = await call("GET", "/users/@me");
      return { bot: id(user.username), botId: id(user.id) };
    },
    async listen({ signal, up, take }) {
      const at = resume?.url ?? (await call("GET", "/gateway/bot")).url;
      let beat: NodeJS.Timeout | undefined, answered = true;
      try {
        await socketSession(() => socket(`${at}/?v=10&encoding=json`), signal, ({ op, d, s, t }, send, end) => {
          if (typeof s === "number") seq = s;
          if (op === 10) {
            const heartbeat = () => {
              if (!answered) return end(new Error("The line is dead."));
              answered = false;
              send({ op: 1, d: seq });
            };
            beat = setInterval(heartbeat, d.heartbeat_interval);
            send(resume ? { op: 6, d: { token, session_id: resume.session, seq } } : { op: 2, d: { token, intents: DIRECT_MESSAGES, properties: { os: process.platform, browser: "LahLah OPC", device: "LahLah OPC" } } });
          } else if (op === 1) send({ op: 1, d: seq });
          else if (op === 11) answered = true;
          else if (op === 7) return true;
          else if (op === 9) {
            if (!d) resume = null;
            throw new Error("A new session is needed.");
          } else if (op === 0 && t === "READY") {
            resume = { session: d.session_id, url: d.resume_gateway_url };
            me = id(d.user?.id);
            up();
          } else if (op === 0 && t === "RESUMED") up();
          else if (op === 0 && t === "MESSAGE_CREATE") {
            // Direct messages only: a server, a bot and the bot itself are nothing.
            const m = channelParse.discord(d, me);
            if (m) take({ chat: m.address, user: m.from, name: m.name, text: m.text, other: !m.text });
          } else if (op === 0 && t === "INTERACTION_CREATE" && d.type === 3 && !d.guild_id) {
            void call("POST", `/interactions/${d.id}/${d.token}/callback`, { type: 6 }).catch(() => {});
            take({ chat: id(d.channel_id), user: id(d.user?.id), name: "", text: "", button: id(d.data?.custom_id) });
          }
        }, (code) => {
          if (code === 4004) return new Problem("Discord does not know this token. Reset it on the Bot page of your app, and copy the new one.", { fatal: true });
          if (code >= 4010 && code <= 4014) return new Problem(`Discord closed the connection (${code}).`, { fatal: true });
          if (code === 4007 || code === 4009) resume = null;
          return null;
        });
      } finally {
        clearInterval(beat);
      }
    },
    send: async (chat, text, buttons) => id((await call("POST", `/channels/${chat}/messages`, {
      content: text, flags: 4, allowed_mentions: { parse: [] },
      ...(buttons ? { components: [{ type: 1, components: buttons.map((b, i) => ({ type: 2, style: i === 0 && buttons.length > 1 ? 1 : 2, label: b.label, custom_id: b.data })) }] } : {}),
    })).id),
    settle: (chat, message) => call("PATCH", `/channels/${chat}/messages/${message}`, { components: [] }),
    typing: (chat) => call("POST", `/channels/${chat}/typing`),
  };
}

// ---- Slack, in Socket Mode: https://docs.slack.dev/apis/events-api/using-socket-mode ----
/** A line that died without a word is noticed at the latest after this. Slack sends again what it could not deliver. */
const SLACK_RENEW_MS = 20 * 60_000;
const SLACK_QUESTION = "Allow this?";
function slack({ token = "", appToken = "" }: ChannelTokens, { fetch, socket, api }: ChatDeps): ChatApp {
  const events: string[] = [];
  async function call(method: string, body: object = {}, bearer = token): Promise<any> {
    const r = await fetch(`${api?.slack ?? "https://slack.com/api"}/${method}`, { method: "POST", headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_MS) });
    if (r.status === 429) throw new Problem("Slack: too many messages.", { wait: Number(r.headers.get("retry-after")) || 5 });
    const answer: any = await r.json().catch(() => ({}));
    if (answer.ok === true) return answer;
    const why = id(answer.error);
    if (!why || r.status >= 500 || /^(internal_error|fatal_error|service_unavailable|request_timeout)$/.test(why)) throw new Error("No answer.");
    const which = bearer === token ? "bot token (xoxb-…)" : "app token (xapp-…)";
    if (/^(invalid_auth|not_authed|not_allowed_token_type|token_revoked|token_expired|account_inactive|app_uninstalled)$/.test(why)) throw new Problem(`Slack does not accept the ${which}. Copy it again.`, { fatal: true });
    if (why === "missing_scope") throw new Problem(`The ${which} may not do this. It needs ${id(answer.needed) || "another scope"}.`, { fatal: true });
    if (/socket_mode/.test(why)) throw new Problem("Socket Mode is off in this Slack app. Switch it on under Settings ▸ Socket Mode.", { fatal: true });
    throw new Problem(`Slack: ${why}`);
  }
  const line = async () => String((await call("apps.connections.open", {}, appToken)).url);
  return {
    limit: CHANNELS.slack.limit,
    async check() {
      if (!token.startsWith("xoxb-")) throw new Problem("The bot token starts with xoxb-. You find it under OAuth & Permissions.");
      if (!appToken.startsWith("xapp-")) throw new Problem("The app token starts with xapp-. You make it under Basic Information ▸ App-Level Tokens.");
      const me = await call("auth.test");
      await line();
      return { bot: id(me.user), botId: id(me.user_id) };
    },
    async listen({ signal, up, take }) {
      const url = await line();
      const renew = AbortSignal.any([signal, AbortSignal.timeout(SLACK_RENEW_MS)]);
      await socketSession(() => socket(url), renew, ({ type, envelope_id, payload }, send) => {
        if (type === "hello") return up();
        if (type === "disconnect") return true;
        if (!envelope_id) return;
        send({ envelope_id });
        if (type === "events_api") {
          const e = payload?.event;
          // Slack sends an event again when it is not sure that it arrived.
          if (events.includes(payload?.event_id)) return;
          events.push(payload?.event_id);
          if (events.length > 200) events.shift();
          // Direct messages only: a channel, a bot and an edit (any subtype) are nothing.
          const m = channelParse.slack(e);
          if (!m) return;
          const text = m.text.replace(/<(https?:[^|>]+)(?:\|[^>]*)?>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
          take({ chat: m.address, user: m.from, name: "", text, other: !text });
        } else if (type === "interactive" && payload?.type === "block_actions") {
          take({ chat: id(payload.channel?.id), user: id(payload.user?.id), name: "", text: "", button: id(payload.actions?.[0]?.value) });
        }
      });
    },
    async send(chat, text, buttons) {
      const sent = await call("chat.postMessage", { channel: chat, text: toSlack(text), unfurl_links: false, unfurl_media: false });
      if (!buttons) return id(sent.ts);
      // A block holds less text than a message, so the buttons come in one of their own.
      return id((await call("chat.postMessage", { channel: chat, text: SLACK_QUESTION, blocks: [
        { type: "section", text: { type: "plain_text", text: SLACK_QUESTION } },
        { type: "actions", elements: buttons.map((b, i) => ({ type: "button", action_id: `answer_${i}`, value: b.data, text: { type: "plain_text", text: b.label } })) },
      ] })).ts);
    },
    settle: (chat, message) => call("chat.update", { channel: chat, ts: message, text: SLACK_QUESTION, blocks: [{ type: "section", text: { type: "plain_text", text: SLACK_QUESTION } }] }),
  };
}

// ---- Matrix: https://spec.matrix.org/latest/client-server-api/ ----
function matrix(server: string, token: string, { fetch }: ChatDeps): ChatApp {
  const call = (method: string, path: string, body?: object, signal?: AbortSignal) => serverCall("Matrix", fetch, method, `${server}/_matrix/client/v3${path}`, token, body, signal);
  let me = "", since: string | null = null, first = true;
  const whoami = async () => {
    const user = id((await call("GET", "/account/whoami"))?.user_id);
    if (!user) throw new Problem("This is not a Matrix homeserver, or the token is not an account's.", { fatal: true });
    return user;
  };
  return {
    limit: CHANNELS.matrix.limit,
    async check() {
      me = await whoami();
      return { bot: me, botId: me };
    },
    async listen({ signal, up, take }) {
      if (!me) me = await whoami();
      if (first) {
        // What was said before now is not answered.
        since = channelParse.matrix(await call("GET", "/sync?timeout=0"), me).next;
        first = false;
        return up();
      }
      const sync = channelParse.matrix(await call("GET", `/sync?timeout=30000&since=${encodeURIComponent(since ?? "")}`, undefined, AbortSignal.any([signal, AbortSignal.timeout(75_000)])), me);
      since = sync.next ?? since;
      up();
      for (const room of sync.invites) await call("POST", `/join/${encodeURIComponent(room)}`, {}).catch(() => {});
      for (const m of sync.messages) {
        if (signal.aborted) return;
        // A room of two: the bot and one other. In a larger room others would read the answers.
        const members = await call("GET", `/rooms/${encodeURIComponent(m.address)}/joined_members`).catch(() => null);
        if (Object.keys(members?.joined ?? {}).length === 2) take({ chat: m.address, user: m.from, name: "", text: m.text, other: !m.text });
      }
    },
    send: async (chat, text) => id((await call("PUT", `/rooms/${encodeURIComponent(chat)}/send/m.room.message/${randomUUID()}`, { msgtype: "m.text", body: text }))?.event_id),
    settle: async () => {},
  };
}

// ---- Mattermost: https://developers.mattermost.com/api-documentation/ ----
function mattermost(server: string, token: string, { fetch, socket }: ChatDeps): ChatApp {
  const call = (method: string, path: string, body?: object) => serverCall("Mattermost", fetch, method, `${server}/api/v4${path}`, token, body);
  let me = "";
  const whoami = async () => {
    const user = await call("GET", "/users/me"), mine = id(user?.id);
    if (!mine) throw new Problem("This is not a Mattermost server, or the token is not a bot's.", { fatal: true });
    return { bot: id(user.username), botId: mine };
  };
  return {
    limit: CHANNELS.mattermost.limit,
    async check() {
      const bot = await whoami();
      me = bot.botId;
      return bot;
    },
    async listen({ signal, up, take }) {
      if (!me) me = (await whoami()).botId;
      // A program cannot send the token as a header here, so it is the first message on the line, as Mattermost's own apps do.
      await socketSession(() => socket(`${server.replace(/^http/, "ws")}/api/v4/websocket`), signal, (event) => {
        if (event?.event === "hello") return up();
        const m = channelParse.mattermost(event, me);
        if (m) take({ chat: m.address, user: m.from, name: m.name, text: m.text, other: !m.text });
      }, undefined, (send) => send({ seq: 1, action: "authentication_challenge", data: { token } }));
    },
    send: async (chat, text) => id((await call("POST", "/posts", { channel_id: chat, message: text }))?.id),
    settle: async () => {},
  };
}

// ---- Signal, through signal-cli: https://github.com/AsamK/signal-cli ----
function signal(number: string, { signalCli = ["signal-cli"], second = 1000 }: ChatDeps): ChatApp {
  let program: ChildProcessWithoutNullStreams | null = null;
  const checked = () => {
    if (!/^\+\d{7,15}$/.test(number)) throw new Problem("Give the bot's number with its country code, such as +6591234567.", { fatal: true });
  };
  return {
    limit: CHANNELS.signal.limit,
    async check() {
      checked();
      return { bot: number, botId: number };
    },
    listen({ signal: stop, up, take }) {
      return new Promise<void>((resolve, reject) => {
        checked();
        if (stop.aborted) return resolve();
        const missing = () => new Problem("signal-cli did not start. Install it first (on a Mac: brew install signal-cli), and register the bot's number with it.", { fatal: true });
        let child: ChildProcessWithoutNullStreams;
        try {
          // The number was checked above, so nothing the owner typed can be read as a command.
          child = spawn(signalCli[0], [...signalCli.slice(1), "-a", number, "jsonRpc"], { shell: process.platform === "win32" && signalCli[0] === "signal-cli", windowsHide: true });
        } catch {
          return reject(missing());
        }
        program = child;
        let buffer = "", said = "", over = false;
        // It prints nothing when it starts well; a program that is still there after two seconds has signed in.
        const started = setTimeout(() => { if (!over) up(); }, 2 * second);
        const end = (error?: Error) => {
          if (over) return;
          over = true;
          clearTimeout(started);
          stop.removeEventListener("abort", quit);
          if (program === child) program = null;
          child.kill();
          if (error) reject(error);
          else resolve();
        };
        const quit = () => end();
        stop.addEventListener("abort", quit);
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          buffer += chunk;
          for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
            const line = buffer.slice(0, at);
            buffer = buffer.slice(at + 1);
            let value: unknown = null;
            try {
              value = JSON.parse(line);
            } catch {
              continue;
            }
            const m = channelParse.signal(value);
            if (m && !over) take({ chat: m.address, user: m.from, name: m.name, text: m.text, other: !m.text });
          }
        });
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => { said = (said + chunk).slice(-300); });
        child.stdin.on("error", () => {});
        child.on("error", () => end(missing()));
        child.on("close", (code) => {
          const words = said.trim();
          if (code === 127 || /not recognized|command not found|ENOENT/i.test(words)) return end(missing());
          end(new Problem(words ? `signal-cli: ${words}` : `signal-cli ended. Is it installed, and is ${number} registered with it?`, { fatal: /not registered/i.test(words) }));
        });
      });
    },
    async send(chat, text) {
      if (!program || program.exitCode !== null) throw new Problem("Signal is not connected.");
      const call = randomUUID();
      program.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "send", id: call, params: { recipient: [chat], message: text } })}\n`);
      return call;
    },
    settle: async () => {},
  };
}

// ---- WhatsApp, as a linked device: electron/whatsappBridge.ts ----
const numberOf = (v: unknown) => (typeof v === "string" && /^\d{6,20}$/.test(v) ? v : "");
function whatsapp({ whatsApp, second = 1000 }: ChatDeps): ChatApp {
  const folder = whatsApp ? path.join(whatsApp.dir, "auth") : "";
  let line: WhatsAppLine | null = null, linked = false, next = 1, leaving = false;
  let allowed: { op: "allow"; own: boolean; numbers: string[] } = { op: "allow", own: true, numbers: [] };
  const waiting = new Map<number, (problem?: string) => void>();
  const missing = () => new Problem("WhatsApp is not part of this copy of LahLah OPC.", { fatal: true });
  /** A phone has scanned a code: the sign-in names the account. Nothing of the file is kept or shown. */
  const signedIn = () => {
    try {
      return typeof JSON.parse(fs.readFileSync(path.join(folder, "creds.json"), "utf8"))?.me?.id === "string";
    } catch {
      return false;
    }
  };
  const forget = () => {
    try {
      if (folder) fs.rmSync(folder, { recursive: true, force: true });
    } catch {
      // The next link writes over it.
    }
  };
  return {
    limit: CHANNELS.whatsapp.limit,
    async check() {
      if (!whatsApp) throw missing();
      return { bot: "", botId: "whatsapp" };
    },
    signedIn,
    allow(own, numbers) {
      allowed = { op: "allow", own, numbers };
      line?.post(allowed);
    },
    listen({ signal, up, take, note, linked: number }) {
      return new Promise<void>((resolve, reject) => {
        if (!whatsApp) return reject(missing());
        if (signal.aborted) return resolve();
        note?.({ note: "Starting…" });
        const mine = whatsApp.start(folder);
        let over = false, unscanned = 0;
        line = mine;
        linked = false;
        const end = (error?: Error) => {
          if (over) return;
          over = true;
          signal.removeEventListener("abort", quit);
          if (line === mine) {
            line = null;
            linked = false;
          }
          for (const answer of [...waiting.values()]) answer("WhatsApp is not connected.");
          // When the owner disconnects, the process first tells WhatsApp, then signOut ends it.
          if (!leaving) mine.kill();
          if (error) reject(error);
          else resolve();
        };
        const quit = () => end();
        signal.addEventListener("abort", quit);
        mine.on((m) => {
          if (over || !m || typeof m !== "object") return;
          if (typeof m.id === "number") return waiting.get(m.id)?.(typeof m.problem === "string" ? m.problem : undefined);
          if (m.event === "qr" && typeof m.qr === "string" && m.qr.length <= 2000) note?.({ state: "connecting", qr: m.qr, note: "Scan the code with your phone" });
          else if (m.event === "open") {
            linked = true;
            number?.(numberOf(m.number));
            up();
          } else if (m.event === "waiting") {
            linked = false;
            // A code that nobody scans runs out. After three of them this stops asking WhatsApp for more.
            if (!signedIn() && ++unscanned >= 3) return end(new Problem("The code was not scanned in time. Connect again for a new code.", { fatal: true }));
            note?.({ state: "connecting", qr: undefined, note: "Waiting for the network…" });
          } else if (m.event === "loggedOut") {
            forget();
            end(new Problem("WhatsApp ended the link. Connect again to scan a new code.", { fatal: true }));
          } else if (m.event === "message" && linked) {
            const from = numberOf(m.from), text = typeof m.text === "string" ? m.text : "";
            if (from) take({ chat: from, user: from, name: "", text, other: !text, self: m.self === true });
          }
        });
        mine.onExit((words) => end(new Problem(`The WhatsApp link stopped.${words ? ` ${words.slice(-200)}` : ""}`)));
        mine.post(allowed);
      });
    },
    send(chat, text) {
      const to = line;
      if (!to || !linked) return Promise.reject(new Problem("WhatsApp is not connected."));
      const id = next++;
      return new Promise<string>((resolve, reject) => {
        const answer = (problem?: string) => {
          clearTimeout(timer);
          waiting.delete(id);
          if (problem === undefined) resolve(String(id));
          else reject(new Problem(problem));
        };
        const timer = setTimeout(() => answer("WhatsApp did not answer."), 60 * second);
        waiting.set(id, answer);
        to.post({ op: "send", id, to: chat, text: toWhatsApp(text) });
      });
    },
    settle: async () => {},
    async typing(chat) {
      if (linked) line?.post({ op: "typing", to: chat });
    },
    async signOut() {
      const mine = line;
      if (mine) {
        leaving = true;
        mine.post({ op: "logout" });
        await new Promise<void>((done) => {
          mine.onExit(() => done());
          setTimeout(done, 2 * second);
        });
        mine.kill();
        leaving = false;
      }
      forget();
    },
  };
}
