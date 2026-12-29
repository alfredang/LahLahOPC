// A stand-in for the WhatsApp library (Baileys) on this computer, and the line the app talks over, run in this
// process. Nothing here reaches WhatsApp, and no number is ever linked. Node runs this file as it is.
import fs from "node:fs";
import path from "node:path";
import type { WhatsAppLine } from "../electron/chatApps";
import { whatsAppBridge, type BridgeRequest, type WhatsAppLibrary } from "../electron/whatsappBridge";

export const LINKED = "6591230000";
/** WhatsApp's id of a number, as the library gives it. */
export const jid = (number: string) => `${number}@s.whatsapp.net`;

export function fakeWhatsApp() {
  const sockets: any[] = [];
  const state = { sent: [] as { to: string; text: string; id: string }[], typing: [] as string[], loggedOut: 0, folders: [] as string[], killed: 0, exits: [] as number[] };
  let n = 0;
  const lib: WhatsAppLibrary = {
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
    async useMultiFileAuthState(folder) {
      state.folders.push(folder);
      return { state: { creds: {}, keys: {} }, saveCreds: () => fs.writeFileSync(path.join(folder, "creds.json"), JSON.stringify(sockets.at(-1)?.user ? { me: { id: sockets.at(-1).user.id } } : {})) };
    },
    fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 7], isLatest: true }),
    generateMessageIDV2: () => `OUT${++n}`,
    normalizeMessageContent: (m: any) => m?.ephemeralMessage?.message ?? m,
    makeWASocket(config) {
      const listeners = new Map<string, ((data: any) => void)[]>();
      const sock = {
        config, user: undefined as undefined | { id: string; lid: string },
        ev: { on: (event: string, f: (data: any) => void) => void listeners.set(event, [...(listeners.get(event) ?? []), f]) },
        emit: (event: string, data?: unknown) => listeners.get(event)?.forEach((f) => f(data)),
        sendMessage: async (to: string, content: { text: string }, options: { messageId: string }) => void state.sent.push({ to, text: content.text, id: options.messageId }),
        sendPresenceUpdate: async (_kind: string, to: string) => void state.typing.push(to),
        logout: async () => void state.loggedOut++,
      };
      sockets.push(sock);
      return sock;
    },
  };
  const last = () => sockets.at(-1);
  return {
    lib, state, sockets, last,
    /** WhatsApp shows a code to scan, then the phone scans it. */
    qr: (code = "2@fake-code,for-tests,only") => last().emit("connection.update", { qr: code }),
    open: (number = LINKED) => {
      last().user = { id: `${number}:3@s.whatsapp.net`, lid: "111222333:3@lid" };
      last().emit("creds.update");
      last().emit("connection.update", { connection: "open" });
    },
    close: (code: number) => last().emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: code } } } }),
    /** A message arrives on the account. `key` says in which chat and from whom. */
    message: (text: string | null, key: { remoteJid: string; fromMe?: boolean; remoteJidAlt?: string; id?: string }, more: { type?: string; at?: number } = {}) =>
      last().emit("messages.upsert", { type: more.type ?? "notify", messages: [{ key: { id: `IN${++n}`, ...key }, messageTimestamp: more.at ?? Math.floor(Date.now() / 1000), message: text === null ? { imageMessage: {} } : { conversation: text } }] }),
    /** The owner writes in their chat with themselves. */
    self: (text: string) => last().emit("messages.upsert", { type: "append", messages: [{ key: { id: `IN${++n}`, remoteJid: jid(LINKED), fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: text } }] }),
  };
}

/** The line to the process that holds the link, with the bridge and the stand-in library on the other end. */
export function fakeLine(fake: ReturnType<typeof fakeWhatsApp>) {
  return (folder: string): WhatsAppLine => {
    const listeners: ((m: any) => void)[] = [], exits: ((words: string) => void)[] = [];
    let gone = false, killed = false;
    const end = (code: number) => {
      if (gone) return;
      gone = true;
      fake.state.exits.push(code);
      queueMicrotask(() => exits.forEach((l) => l("")));
    };
    // A process that was ended does nothing more: here, it never gets to start the library again.
    const lib = { ...fake.lib, useMultiFileAuthState: (f: string) => (killed ? new Promise<never>(() => {}) : fake.lib.useMultiFileAuthState(f)) };
    const bridge = whatsAppBridge(lib, folder, (m) => queueMicrotask(() => { if (!killed) listeners.forEach((l) => l(m)); }), { exit: end, second: 5 });
    void bridge.start();
    return {
      post: (m) => { if (!gone) void bridge.request(m as BridgeRequest); },
      on: (l) => void listeners.push(l),
      onExit: (l) => void exits.push(l),
      kill: () => {
        if (!gone) fake.state.killed++;
        gone = killed = true;
      },
    };
  };
}
