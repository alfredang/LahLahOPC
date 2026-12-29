// WhatsApp as a linked device, like WhatsApp Web, through the unofficial library Baileys. This file is the whole of
// what the app does with the library; it takes the library as a parameter, so tests run it against a stand-in and
// never reach WhatsApp. electron/whatsappProcess.ts runs it in a process of its own.
//
//   app -> { op: "allow", own: true, numbers: ["6591234567"] }  who may write to the agents; own: the owner, in their chat with themselves
//          { op: "send", id: 1, to: "6591234567", text: "…" } -> { id: 1 } or { id: 1, problem: "…" }
//          { op: "typing", to: "…" }   { op: "logout" }
//   out -> { event: "qr", qr } { event: "open", number } { event: "waiting" } { event: "loggedOut" }
//          { event: "message", from, self, text }
// Every other chat on the account is dropped here: the app never sees it.
import fs from "node:fs";

/** The part of Baileys this app uses. */
export interface WhatsAppLibrary {
  makeWASocket(config: Record<string, unknown>): any;
  useMultiFileAuthState(folder: string): Promise<{ state: unknown; saveCreds(): unknown }>;
  fetchLatestWaWebVersion(options: object): Promise<{ version: unknown; isLatest?: boolean }>;
  generateMessageIDV2(user?: string): string;
  normalizeMessageContent(message: unknown): any;
  DisconnectReason: { loggedOut: number; restartRequired: number };
}
export type BridgeRequest = { op: "allow"; own?: boolean; numbers?: unknown[] } | { op: "send"; id: number; to: string; text: string } | { op: "typing"; to: string } | { op: "logout" };
export interface BridgeOptions {
  /** Ends the process. */
  exit(code: number): void;
  now?(): number;
  /** Milliseconds in a "second" of waiting: tests are in a hurry. */
  second?: number;
}

/** The number in a WhatsApp id: "6591234567:12@s.whatsapp.net" is 6591234567. */
export const digits = (id: unknown) => (typeof id === "string" ? id.replace(/[:@].*/, "") : "");
const address = (to: string) => {
  if (!/^\d{6,20}$/.test(to)) throw new Error("That is not a WhatsApp number.");
  return `${to}@s.whatsapp.net`;
};
/** The library writes a log; nothing of it is kept, so no message and no key reaches a file. */
const silent: Record<string, unknown> = { level: "silent", trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
silent.child = () => silent;

export function whatsAppBridge(lib: WhatsAppLibrary, folder: string, say: (message: object) => void, { exit, now = Date.now, second = 1000 }: BridgeOptions) {
  let sock: any = null, allowed = new Set<string>(), own = false, failures = 0, closing = false;
  const sent = new Set<string>(), started = Math.floor(now() / 1000);
  /** The link is over: nothing of the sign-in stays on this computer. */
  const forget = () => {
    try {
      fs.rmSync(folder, { recursive: true, force: true });
    } catch {
      // The app removes it too.
    }
  };
  const remember = (id: string) => {
    sent.add(id);
    if (sent.size > 500) sent.delete(sent.values().next().value!);
  };

  /** Who wrote, or null when it is not for the agents. */
  function sender(key: any): { from: string; self: boolean } | null {
    const chat: string = typeof key?.remoteJid === "string" ? key.remoteJid : "";
    // No groups, status or channels.
    if (!/@(s\.whatsapp\.net|lid)$/.test(chat)) return null;
    const mine = [digits(sock?.user?.id), digits(sock?.user?.lid)].filter(Boolean);
    if (key.fromMe) return own && mine.includes(digits(chat)) ? { from: digits(sock.user.id), self: true } : null;
    // The phone number is on one of the two; the other is WhatsApp's own id for the person.
    const number = [chat, key.remoteJidAlt].find((id) => typeof id === "string" && id.endsWith("@s.whatsapp.net"));
    return number && allowed.has(digits(number)) ? { from: digits(number), self: false } : null;
  }

  async function connect(): Promise<void> {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await lib.useMultiFileAuthState(folder);
    const latest = await lib.fetchLatestWaWebVersion({}).catch(() => null);
    const current = (sock = lib.makeWASocket({
      ...(latest?.isLatest ? { version: latest.version } : {}),
      auth: state,
      logger: silent,
      browser: ["LahLah OPC", "Desktop", "1.0"],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      emitOwnEvents: false,
      // Lets WhatsApp finish its retry handshake; without it such messages arrive empty.
      getMessage: async () => ({ conversation: "" }),
    }));
    current.ev.on("creds.update", saveCreds);
    current.ev.on("connection.update", ({ connection, lastDisconnect, qr }: any) => {
      if (current !== sock || closing) return;
      if (typeof qr === "string" && qr) say({ event: "qr", qr });
      if (connection === "open") {
        failures = 0;
        say({ event: "open", number: digits(current.user?.id) });
      }
      if (connection === "close") {
        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === lib.DisconnectReason.loggedOut) {
          closing = true;
          forget();
          say({ event: "loggedOut" });
          return exit(0);
        }
        say({ event: "waiting" });
        // "Restart required" is asked for right after pairing.
        const wait = code === lib.DisconnectReason.restartRequired ? 0 : Math.min(60, 2 ** ++failures) * second;
        setTimeout(() => void connect().catch(stopped), wait);
      }
    });
    current.ev.on("messages.upsert", ({ messages, type }: any) => {
      // Messages to yourself arrive as "append".
      if (current !== sock || (type !== "notify" && type !== "append") || !Array.isArray(messages)) return;
      for (const message of messages) {
        const id = message?.key?.id;
        if (!message?.message || typeof id !== "string" || sent.has(id)) continue;
        // Old ones come again after pairing.
        if (Number(message.messageTimestamp || 0) < started - 600) continue;
        const who = sender(message.key);
        if (!who) continue;
        remember(id);
        const content = lib.normalizeMessageContent(message.message);
        const text = content?.conversation || content?.extendedTextMessage?.text || "";
        if (!text && !(content?.imageMessage || content?.documentMessage || content?.audioMessage || content?.videoMessage)) continue;
        say({ event: "message", ...who, text: String(text) });
      }
    });
  }

  function stopped(error: unknown) {
    // The last words of the process: the app shows them. Never a key: only what went wrong.
    process.stderr.write(`${(error as Error)?.message || String(error)}\n`);
    exit(1);
  }

  async function run(request: BridgeRequest) {
    switch (request?.op) {
      case "allow":
        own = request.own === true;
        allowed = new Set((Array.isArray(request.numbers) ? request.numbers : []).map(String));
        break;
      case "typing":
        await sock?.sendPresenceUpdate("composing", address(String(request.to)));
        break;
      case "send": {
        if (!sock?.user) throw new Error("WhatsApp is not connected.");
        // Known before it goes out, so the agent never answers its own message.
        const messageId = lib.generateMessageIDV2(sock.user.id);
        remember(messageId);
        await sock.sendMessage(address(String(request.to)), { text: String(request.text) }, { messageId });
        say({ id: request.id });
        break;
      }
      case "logout":
        closing = true;
        await Promise.resolve(sock?.logout()).catch(() => {});
        forget();
        say({ event: "loggedOut" });
        exit(0);
    }
  }

  return {
    start: () => connect().catch(stopped),
    /** One request of the app. A message that could not be sent is answered with the reason. */
    request: (request: BridgeRequest) => run(request).catch((error: Error) => {
      if (request?.op === "send" && typeof request.id === "number") say({ id: request.id, problem: error?.message || "WhatsApp did not take the message." });
    }),
  };
}
