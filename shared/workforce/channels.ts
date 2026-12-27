// Chatting with an agent from the owner's phone: what the window and the main process share, and how an
// agent's Markdown looks in each chat app. The chats themselves run in electron/channels.ts.
export const CHANNEL_KINDS = ["telegram", "discord", "slack"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/** One agent's bot in one chat app. Kept in device.json by "<kind>:<member id>"; its tokens are in the secret store. */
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
}
/** How a bot is doing now. `code` is the open pairing: whoever sends it first is the owner. */
export interface ChannelStatus { state: "connecting" | "on" | "failed"; problem?: string; code?: string; until?: number }

export const CHANNELS: Record<ChannelKind, { label: string; about: string; tokens: { key: "token" | "appToken"; label: string }[] }> = {
  telegram: { label: "Telegram", about: "The quickest to set up. A bot of its own for each agent.", tokens: [{ key: "token", label: "Token" }] },
  discord: { label: "Discord", about: "Direct messages with a bot on a server of yours.", tokens: [{ key: "token", label: "Bot token" }] },
  slack: { label: "Slack", about: "Direct messages with an app in your workspace.", tokens: [{ key: "token", label: "Bot token" }, { key: "appToken", label: "App token" }] },
};
export type ChannelTokens = { token: string; appToken?: string };

export const channelKey = (kind: ChannelKind, memberId: string) => `${kind}:${memberId}`;
export function readChannelKey(key: string): { kind: ChannelKind; memberId: string } | null {
  const [kind, memberId, more] = key.split(":");
  return CHANNEL_KINDS.includes(kind as ChannelKind) && /^[0-9A-Za-z-]{1,64}$/.test(memberId ?? "") && more === undefined ? { kind: kind as ChannelKind, memberId } : null;
}

/** The links in device.json, checked. */
export function readChannels(raw: unknown): Record<string, ChannelLink> {
  if (!raw || typeof raw !== "object") return {};
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return Object.fromEntries(Object.entries(raw as Record<string, Partial<ChannelLink>>).filter(([key, v]) => readChannelKey(key) && v && typeof v === "object").map(([key, v]) => [key, {
    bot: text(v.bot), botId: text(v.botId), chat: text(v.chat), user: text(v.user), name: text(v.name), offset: Number.isSafeInteger(v.offset) ? v.offset! : 0, sendsScheduled: v.sendsScheduled !== false,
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
