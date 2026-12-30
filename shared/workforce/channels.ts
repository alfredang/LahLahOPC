// Chatting with an agent from the owner's phone: what the window and the main process share, and how an
// agent's Markdown looks in each chat app. The chats themselves run in electron/channels.ts.
import { callNames } from "./team";

export const CHANNEL_KINDS = ["telegram", "whatsapp", "discord", "slack", "matrix", "mattermost", "signal"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];
/**
 * The chat services where the chosen agents share one chat: WhatsApp (this computer as a linked device of one number)
 * and the bots of spec section 28. Every one connects outwards from this computer.
 */
export const SHARED_KINDS = ["whatsapp", "discord", "slack", "matrix", "mattermost", "signal"] as const;
export type SharedKind = (typeof SHARED_KINDS)[number];
export const isShared = (kind: string): kind is SharedKind => (SHARED_KINDS as readonly string[]).includes(kind);
/** What stands in the place of an agent's id in the key of a shared bot. */
export const SHARED = "shared";
/** The services that deliver messages only to a public web address, which a desk computer does not have. */
export const WEBHOOK_ONLY = ["LINE", "Microsoft Teams", "Google Chat", "Messenger", "WeCom", "Feishu", "Zalo", "SMS"];

/**
 * A bot in one chat app: one agent's own in Telegram, or the one the chosen agents share in another service.
 * Kept in device.json by "<kind>:<member id>", or "<kind>:shared"; what the owner typed to connect it is in the secret store.
 */
export interface ChannelLink {
  bot: string;
  botId: string;
  /** The owner's own chat with the bot, and the owner there. Empty until paired. */
  chat: string;
  user: string;
  name: string;
  /** Telegram: the next message to fetch. */
  offset: number;
  sendsScheduled: boolean;
  /** A shared bot: the agents that can be reached there, and the one that answered last. */
  agents?: string[];
  last?: string;
  /** WhatsApp: the owner writes in their own chat with themselves (the default), or from one of `numbers` to the linked number. */
  ownChat?: boolean;
  numbers?: string[];
}
/** How a bot is doing now. `code` is the open pairing: whoever sends it first is the owner. */
export interface ChannelStatus { state: "connecting" | "on" | "failed"; problem?: string; code?: string; until?: number; /** WhatsApp: what the phone scans to link this computer, and what is going on. */ qr?: string; note?: string }

export type TokenKey = "token" | "appToken" | "server" | "number";
export interface ChannelField { key: TokenKey; label: string; hint: string; /** Shown as it is typed: an address or a phone number. */ open?: boolean }
const SHARED_ABOUT = "One bot that the agents you choose share. Text only.";
/** `limit` is the longest message the service takes. `setup` says how the CEO makes a shared bot, in one paragraph. */
export const CHANNELS: Record<ChannelKind, { label: string; about: string; limit: number; tokens: ChannelField[]; setup?: string }> = {
  telegram: { label: "Telegram", about: "Every agent gets its own bot, so each one is a separate chat.", limit: 3500, tokens: [{ key: "token", label: "Token", hint: "123456789:AA…" }] },
  whatsapp: {
    label: "WhatsApp", about: "One linked number that the agents you choose share.", limit: 3500, tokens: [],
    setup: "On your phone: WhatsApp, Settings, Linked devices, Link a device. Then scan the code that LahLah OPC shows.",
  },
  discord: {
    label: "Discord", about: SHARED_ABOUT, limit: 2000, tokens: [{ key: "token", label: "Bot token", hint: "From the Bot page of your application" }],
    setup: "Make an application at discord.com/developers, add a bot to it and copy its token. Invite the bot to a server you are in, so that you can write to it directly. It answers direct messages only.",
  },
  slack: {
    label: "Slack", about: SHARED_ABOUT, limit: 4000, tokens: [{ key: "appToken", label: "App-level token", hint: "xapp-…, with connections:write" }, { key: "token", label: "Bot token", hint: "xoxb-…" }],
    setup: "Make an app at api.slack.com/apps. Turn on Socket Mode (this gives the app-level token), subscribe to the bot event message.im, give it the scopes chat:write and im:history, and install it to your workspace (this gives the bot token). Then open the app's Messages tab in Slack.",
  },
  matrix: {
    label: "Matrix", about: SHARED_ABOUT, limit: 4000, tokens: [{ key: "server", label: "Homeserver address", hint: "https://matrix.org", open: true }, { key: "token", label: "Access token", hint: "The bot account's access token" }],
    setup: "Make an account for the bot on your homeserver and copy its access token (in Element: Settings, Help and About, Advanced). Then start a chat with the bot's account; it joins by itself. It answers only in a room of two.",
  },
  mattermost: {
    label: "Mattermost", about: SHARED_ABOUT, limit: 4000, tokens: [{ key: "server", label: "Server address", hint: "https://chat.example.com", open: true }, { key: "token", label: "Bot access token", hint: "From Integrations, Bot Accounts" }],
    setup: "Ask your Mattermost admin for a bot account, or make one under Integrations, Bot Accounts, and copy its token. Then send the bot a direct message.",
  },
  signal: {
    label: "Signal", about: SHARED_ABOUT, limit: 4000, tokens: [{ key: "number", label: "The bot's phone number", hint: "+6591234567", open: true }],
    setup: "Install signal-cli (on a Mac: brew install signal-cli) and register or link a number for the bot with it. A spare number is best. Then write to that number from your own Signal.",
  },
};
/** What the owner typed to connect a bot. All of it is kept with the secrets. */
export type ChannelTokens = Partial<Record<TokenKey, string>>;

export const channelKey = (kind: ChannelKind, memberId: string) => `${kind}:${isShared(kind) ? SHARED : memberId}`;
export function readChannelKey(key: string): { kind: ChannelKind; memberId: string } | null {
  const [kind, memberId, more] = key.split(":");
  return CHANNEL_KINDS.includes(kind as ChannelKind) && /^[0-9A-Za-z-]{1,64}$/.test(memberId ?? "") && more === undefined ? { kind: kind as ChannelKind, memberId } : null;
}

/** Phone numbers as WhatsApp knows them: digits only, with the country code, each once. */
export const phoneNumbers = (typed: unknown[]): string[] => [...new Set(typed.map((n) => (typeof n === "string" ? n.replace(/\D/g, "") : "")).filter((n) => n.length >= 8 && n.length <= 15))];

/** The links in device.json, checked. */
export function readChannels(raw: unknown): Record<string, ChannelLink> {
  if (!raw || typeof raw !== "object") return {};
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return Object.fromEntries(Object.entries(raw as Record<string, Partial<ChannelLink>>).filter(([key, v]) => readChannelKey(key) && v && typeof v === "object").map(([key, v]) => [key, {
    bot: text(v.bot), botId: text(v.botId), chat: text(v.chat), user: text(v.user), name: text(v.name), offset: Number.isSafeInteger(v.offset) ? v.offset! : 0, sendsScheduled: v.sendsScheduled !== false,
    ...(typeof v.ownChat === "boolean" ? { ownChat: v.ownChat } : {}), ...(Array.isArray(v.numbers) ? { numbers: phoneNumbers(v.numbers) } : {}),
    ...(Array.isArray(v.agents) ? { agents: [...new Set(v.agents.filter((id) => typeof id === "string"))] } : {}), ...(typeof v.last === "string" && v.last ? { last: v.last } : {}),
  }]));
}

/** Where a click takes the owner to their bot. Slack has no such address for an app without more rights. */
export const botLink = (kind: ChannelKind, link: ChannelLink, code = "") =>
  kind === "telegram" ? `https://t.me/${link.bot}${code ? `?start=${code}` : ""}` : kind === "discord" ? `https://discord.com/users/${link.botId}` : null;
/** Adds a Discord bot to a server with no rights there: it is enough to write to it. */
export const discordInvite = (botId: string) => `https://discord.com/oauth2/authorize?client_id=${botId}&scope=bot&permissions=0`;
/** Slack's "create an app" page, filled in with just what the chat needs. */
export const slackSetup = (name: string) => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify({
  display_information: { name: name.slice(0, 35) },
  features: { app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false }, bot_user: { display_name: name.slice(0, 80), always_online: false } },
  oauth_config: { scopes: { bot: ["chat:write", "im:history"] } },
  settings: { event_subscriptions: { bot_events: ["message.im"] }, interactivity: { is_enabled: true }, socket_mode_enabled: true, org_deploy_enabled: false, token_rotation_enabled: false },
}))}`;

// ---- the conversation ----
export interface Turn { owner: boolean; text: string }
export const TURN_LIMIT = 24;
/** Between a message from a chat and what was said there before. */
export const EARLIER = "\n\n---\nEarlier in this chat, for context:\n\n";

/** The new message, then what was said before; the newest is kept when it is long. */
export function withEarlier(text: string, turns: Turn[]): string {
  const lines: string[] = [];
  let left = 8000;
  for (const turn of [...turns].reverse()) {
    const line = `${turn.owner ? "Owner" : "You"}: ${turn.text.slice(0, 2000)}`;
    if (line.length > left) break;
    left -= line.length;
    lines.unshift(line);
  }
  return lines.length ? text + EARLIER + lines.join("\n\n") : text;
}

// ---- an agent's Markdown, as chat apps show it ----
/** Splits at paragraphs, then lines, then words, so that no part is longer than the limit. */
export function parts(text: string, limit: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const head = rest.slice(0, limit);
    let end = ["\n\n", "\n", " "].map((s) => head.lastIndexOf(s)).find((i) => i > limit / 3) ?? limit;
    // Not between the two halves of an emoji.
    if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
    out.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  if (rest || !out.length) out.push(rest || "(no answer)");
  return out;
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Changes the text around code blocks, and code blocks on their own. One that is not closed is ordinary text. */
const around = (text: string, plain: (s: string) => string, code: (s: string) => string) => {
  const pieces = text.split("```");
  return pieces.map((p, i) => (i % 2 === 1 && i < pieces.length - 1 ? code(p.replace(/^[A-Za-z0-9+-]*\n/, "")) : plain(p))).join("");
};
const headingsAndBullets = (text: string) => text.replace(/^#{1,6}[ \t]+(.+?)[ \t]*$/gm, (_, h: string) => `**${h.replace(/\*\*/g, "")}**`).replace(/^([ \t]*)[*-][ \t]+/gm, "$1• ");

/** Telegram's few HTML tags. */
export const toTelegram = (text: string) => around(escape(text), (s) => headingsAndBullets(s)
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s"]+)\)/g, '<a href="$2">$1</a>')
  .replace(/`([^`\n]+)`/g, "<code>$1</code>")
  .replace(/\*\*+([^*\n]+?)\*\*+/g, "<b>$1</b>"), (s) => `<pre>${s}</pre>`);
export const toSlack = (text: string) => around(escape(text), (s) => headingsAndBullets(s)
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s|]+)\)/g, "<$2|$1>")
  .replace(/\*\*+([^*\n]+?)\*\*+/g, "*$1*"), (s) => `\`\`\`${s}\`\`\``);

/** WhatsApp's own marks: *bold*, and a link written out. Code blocks stay as they are. */
export const toWhatsApp = (text: string) => around(text, (s) => headingsAndBullets(s)
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
  .replace(/\*\*+([^*\n]+?)\*\*+/g, "*$1*"), (s) => `\`\`\`${s}\`\`\``);

// ---- what each shared service sends, read into a message (spec section 28). Nothing here touches the network. ----
/** A direct message that came in: who wrote it (their id in the service), where the answer goes, and the text. */
export interface ChannelMessage { from: string; address: string; text: string; name: string }
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

/** A text in parts the service takes, cut at line ends where it can. The parts joined are the text. */
export function lineParts(text: string, limit: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const piece = rest.slice(0, limit), end = piece.lastIndexOf("\n");
    let cut = end < 0 ? limit : end + 1;
    // Not between the two halves of an emoji.
    if (end < 0 && /[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest || !out.length) out.push(rest);
  return out;
}

export const channelParse = {
  /** A Discord gateway event's `d` of `MESSAGE_CREATE`. */
  discord(message: unknown, me: string): ChannelMessage | null {
    const m = obj(message), author = obj(m.author), from = str(author.id), channel = str(m.channel_id), text = str(m.content);
    if (str(m.guild_id) !== null || author.bot === true || from === null || from === me || channel === null || text === null) return null;
    return { from, address: channel, text, name: str(author.global_name) ?? str(author.username) ?? "" };
  },
  /** The `event` of a Slack Events API payload. */
  slack(event: unknown): ChannelMessage | null {
    const e = obj(event), from = str(e.user), channel = str(e.channel), text = str(e.text);
    if (e.type !== "message" || e.channel_type !== "im" || str(e.bot_id) !== null || str(e.subtype) !== null || from === null || channel === null || text === null) return null;
    return { from, address: channel, text, name: "" };
  },
  /** A Mattermost web socket event. */
  mattermost(event: unknown, me: string): ChannelMessage | null {
    const e = obj(event), data = obj(e.data);
    if (e.event !== "posted" || data.channel_type !== "D" || typeof data.post !== "string") return null;
    let post: Record<string, any>;
    try {
      post = obj(JSON.parse(data.post));
    } catch {
      return null;
    }
    const from = str(post.user_id), channel = str(post.channel_id), text = str(post.message);
    if (from === null || from === me || channel === null || text === null || (str(post.type) ?? "") !== "") return null;
    return { from, address: channel, text, name: (str(data.sender_name) ?? "").replace(/^@+|@+$/g, "") };
  },
  /** A line `signal-cli jsonRpc` prints. */
  signal(line: unknown): ChannelMessage | null {
    const l = obj(line), envelope = obj(obj(l.params).envelope), data = obj(envelope.dataMessage), text = str(data.message);
    const from = str(envelope.sourceNumber) ?? str(envelope.sourceUuid) ?? str(envelope.source);
    if (l.method !== "receive" || (data.groupInfo !== undefined && data.groupInfo !== null) || text === null || from === null) return null;
    return { from, address: from, text, name: str(envelope.sourceName) ?? "" };
  },
  /** A Matrix `/sync` answer: the text messages of others by room, the rooms that invite the bot, and where to go on. */
  matrix(sync: unknown, me: string): { messages: ChannelMessage[]; invites: string[]; next: string | null } {
    const rooms = obj(obj(sync).rooms), messages: ChannelMessage[] = [];
    for (const [room, value] of Object.entries(obj(rooms.join)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const events = obj(obj(value).timeline).events;
      for (const event of Array.isArray(events) ? events : []) {
        const e = obj(event), content = obj(e.content), from = str(e.sender), text = str(content.body);
        if (e.type !== "m.room.message" || content.msgtype !== "m.text" || from === null || from === me || text === null) continue;
        messages.push({ from, address: room, text, name: "" });
      }
    }
    return { messages, invites: Object.keys(obj(rooms.invite)).sort(), next: str(obj(sync).next_batch) };
  },
};

/** The agent a message starts with (`Nova, …`, `@Nova …`), and the rest of it. A present name wins over a former one (spec section 51), then the longest. */
export function addressed<T extends { name: string; kind?: string; formerly?: string[]; claudeAgent?: string }>(text: string, members: T[]): { member: T; text: string } | null {
  const said = text.trim(), start = said.startsWith("@") ? said.slice(1) : said;
  const names = members.flatMap((member) => callNames(member).map((name) => ({ member, name, own: name === member.name.trim() ? 1 : 0 })));
  for (const { member, name } of names.sort((a, b) => b.own - a.own || b.name.length - a.name.length)) {
    if (start.slice(0, name.length).toLowerCase() !== name.toLowerCase()) continue;
    const rest = start.slice(name.length);
    if (rest && /[\p{L}\p{N}'’]/u.test(rest[0])) continue;
    return { member, text: rest.replace(/^[:,\-–. \n\t，：、。]+|[:,\-–. \n\t，：、。]+$/g, "") };
  }
  return null;
}
