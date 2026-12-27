// The chat apps an agent can be reached on, behind one small interface. Each talks to the app's official
// bot API and nothing else. A token is part of Telegram's addresses, so no address and no error of the
// network goes into a message.
import { toSlack, toTelegram, type ChannelKind, type ChannelTokens } from "../shared/workforce/channels";

export interface Incoming { chat: string; user: string; name: string; text: string; /** What a pressed button carries. */ button?: string; /** Something else than text, such as a picture. */ other?: boolean }
export interface Button { label: string; data: string }
export interface Bot { bot: string; botId: string }
export interface Session { signal: AbortSignal; offset: number; up(): void; seen(offset: number): void; take(message: Incoming): void }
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
}
/** What the chat app itself said no to. */
export class Problem extends Error {
  /** `fatal`: trying again is of no use. `wait`: seconds the app asks for. */
  constructor(message: string, readonly more: { fatal?: boolean; wait?: number; code?: number } = {}) {
    super(message);
  }
}
export interface ChatDeps { fetch: typeof fetch; socket(url: string): WebSocket; /** Other addresses than the real ones, for tests. */ api?: Partial<Record<ChannelKind, string>> }

const id = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const REQUEST_MS = 30_000;

export function chatApp(kind: ChannelKind, tokens: ChannelTokens, deps: ChatDeps): ChatApp {
  return kind === "telegram" ? telegram(tokens.token, deps) : kind === "discord" ? discord(tokens.token, deps) : slack(tokens, deps);
}

/** One socket from open to close. Resolves when `on` returns true or the signal ends it; rejects when it breaks. */
function socketSession(open: () => WebSocket, signal: AbortSignal, on: (message: any, send: (m: unknown) => void, end: (error: Error) => void) => boolean | void, ended: (code: number) => Error | null = () => null): Promise<void> {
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
    ws.onmessage = (e) => {
      if (over) return;
      try {
        // 4000 keeps a Discord session, so that nothing is missed when it goes on.
        if (on(JSON.parse(String(e.data)), (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), (error) => finish(error, 4000))) finish(undefined, 4000);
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
    limit: 3500,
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
    limit: 1900,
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
          else if (op === 0 && t === "MESSAGE_CREATE" && !d.guild_id && !d.author?.bot && id(d.author?.id) !== me) {
            take({ chat: id(d.channel_id), user: id(d.author.id), name: d.author.global_name || d.author.username || "", text: d.content ?? "", other: !d.content });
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
function slack({ token, appToken = "" }: ChannelTokens, { fetch, socket, api }: ChatDeps): ChatApp {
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
    limit: 3500,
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
          if (e?.type !== "message" || e.channel_type !== "im" || e.bot_id || !e.user || (e.subtype && e.subtype !== "file_share")) return;
          const text = id(e.text).replace(/<(https?:[^|>]+)(?:\|[^>]*)?>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
          take({ chat: id(e.channel), user: id(e.user), name: "", text, other: !text });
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
