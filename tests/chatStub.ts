// Stand-ins for Telegram, Discord, Slack, Matrix and Mattermost on this computer, with a small WebSocket server for
// those that need one. They check what the real ones check, as far as the app relies on it. Node runs this file as it is.
// Signal's stand-in is the program tests/signalStub.mjs.
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";

export const TELEGRAM_TOKEN = "123456:TEST-telegram_token";
export const DISCORD_TOKEN = "TEST.discord-token.0123456789";
export const SLACK_TOKENS = { token: "xoxb-test-bot", appToken: "xapp-test-app" };
export const MATRIX_TOKEN = "syt_test_matrix_token";
export const MATTERMOST_TOKEN = "test-mattermost-bot-token";
export interface ChatCall { app: string; method: string; body: any }

export async function chatServer() {
  const calls: ChatCall[] = [];
  const updates: any[] = [];
  let nextUpdate = 100, nextMessage = 1, wake = () => {}, wakeMatrix = () => {}, batch = 0;
  /** What Matrix has not handed out yet: messages by room, and rooms that invite the bot. */
  const rooms: { join: Record<string, any>; invite: Record<string, any> }[] = [];
  const state = { webhook: "", refuse: null as null | { status: number; json: object; times: number }, conflict: false, sockets: [] as ReturnType<typeof line>[], app: [] as any[], members: {} as Record<string, number> };

  /** One WebSocket: text frames up to 64 KB, which is all the tests need. */
  function line(socket: Socket, path: string) {
    let buffer = Buffer.alloc(0);
    const got: any[] = [];
    const frame = (op: number, data: Buffer) => socket.write(Buffer.concat([data.length < 126 ? Buffer.from([0x80 | op, data.length]) : Buffer.from([0x80 | op, 126, data.length >> 8, data.length & 255]), data]));
    const me = {
      path, got, open: true,
      send: (m: unknown) => frame(1, Buffer.from(JSON.stringify(m))),
      close: (code = 1000) => { frame(8, Buffer.from([code >> 8, code & 255])); socket.end(); },
      on: (_m: any) => {},
    };
    socket.on("error", () => {});
    socket.on("close", () => (me.open = false));
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        let size = buffer[1] & 127, at = 2;
        if (size === 126) { if (buffer.length < 4) return; size = buffer.readUInt16BE(2); at = 4; }
        if (buffer.length < at + 4 + size) return;
        const mask = buffer.subarray(at, at + 4), data = Buffer.from(buffer.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i % 4]));
        const op = buffer[0] & 15;
        buffer = buffer.subarray(at + 4 + size);
        if (op === 8) { frame(8, data); socket.end(); } else if (op === 1) { const m = JSON.parse(data.toString()); got.push(m); me.on(m); }
      }
    });
    state.sockets.push(me);
    return me;
  }

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const text = Buffer.concat(chunks).toString(), body = text ? JSON.parse(text) : {};
      const reply = (status: number, json: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(status === 204 ? "" : JSON.stringify(json)); };
      const address = new URL(req.url ?? "", "http://127.0.0.1"), [, app, ...rest] = address.pathname.split("/");
      const method = app === "telegram" ? rest[1] : `${app === "discord" || app === "matrix" || app === "mattermost" ? `${req.method} ` : ""}${rest.join("/").replace(/^_matrix\/client\/v3\/|^api\/v4\//, "")}`;
      if (method !== "getUpdates" && method !== "GET sync") calls.push({ app, method, body });
      if (state.refuse && /sendMessage|\/messages$|postMessage/.test(method) && state.refuse.times-- > 0) return reply(state.refuse.status, state.refuse.json);
      if (app === "telegram") {
        if (rest[0] !== `bot${TELEGRAM_TOKEN}`) return reply(401, { ok: false, error_code: 401, description: "Unauthorized" });
        if (method === "getMe") return reply(200, { ok: true, result: { id: 123456, username: "nova_test_bot" } });
        if (method === "getWebhookInfo") return reply(200, { ok: true, result: { url: state.webhook } });
        if (method === "getUpdates") {
          if (state.conflict) return reply(409, { ok: false, error_code: 409, description: "Conflict" });
          const from = () => updates.filter((u) => u.update_id >= (body.offset ?? 0));
          if (!from().length && body.timeout) await Promise.race([new Promise<void>((r) => (wake = r)), new Promise((r) => res.on("close", r))]);
          return res.destroyed ? undefined : reply(200, { ok: true, result: from() });
        }
        return reply(200, { ok: true, result: { message_id: nextMessage++ } });
      }
      if (app === "discord") {
        if (method.includes("/callback")) return reply(204, null);
        if (req.headers.authorization !== `Bot ${DISCORD_TOKEN}`) return reply(401, { message: "401: Unauthorized" });
        if (method === "GET users/@me") return reply(200, { id: "900", username: "nova-bot" });
        if (method === "GET gateway/bot") return reply(200, { url: `ws://127.0.0.1:${port()}/discord-socket` });
        return method.endsWith("/typing") ? reply(204, null) : reply(200, { id: String(nextMessage++) });
      }
      if (app === "slack") {
        const token = req.headers.authorization?.slice(7);
        if (token !== (method === "apps.connections.open" ? SLACK_TOKENS.appToken : SLACK_TOKENS.token)) return reply(200, { ok: false, error: "invalid_auth" });
        if (method === "auth.test") return reply(200, { ok: true, user: "nova", user_id: "U900" });
        if (method === "apps.connections.open") return reply(200, { ok: true, url: `ws://127.0.0.1:${port()}/slack-socket` });
        return reply(200, { ok: true, ts: `1.${nextMessage++}` });
      }
      if (app === "matrix") {
        if (req.headers.authorization !== `Bearer ${MATRIX_TOKEN}`) return reply(401, { errcode: "M_UNKNOWN_TOKEN" });
        if (method === "GET account/whoami") return reply(200, { user_id: "@bot:home.test" });
        if (method === "GET sync") {
          if (address.searchParams.get("timeout") !== "0" && !rooms.length) await Promise.race([new Promise<void>((r) => (wakeMatrix = r)), new Promise((r) => res.on("close", r))]);
          if (res.destroyed) return;
          const next = address.searchParams.get("since") === null ? {} : rooms.shift() ?? {};
          return reply(200, { next_batch: `s${++batch}`, rooms: next });
        }
        if (method.endsWith("/joined_members")) return reply(200, { joined: Object.fromEntries(Array.from({ length: state.members[decodeURIComponent(rest[4])] ?? 2 }, (_, i) => [`@m${i}:home.test`, {}])) });
        return reply(200, method.includes("/send/") ? { event_id: `$e${nextMessage++}` } : {});
      }
      if (app === "mattermost") {
        if (req.headers.authorization !== `Bearer ${MATTERMOST_TOKEN}`) return reply(401, { id: "api.context.session_expired.app_error" });
        if (method === "GET users/me") return reply(200, { id: "bot1", username: "lahlah-bot" });
        return reply(200, { id: `p${nextMessage++}` });
      }
      reply(404, {});
    });
  });
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const ws = line(socket as Socket, req.url ?? "");
    if (ws.path.startsWith("/slack")) return ws.send({ type: "hello" });
    if (ws.path.startsWith("/mattermost")) {
      ws.on = (m) => (m.action === "authentication_challenge" && m.data?.token === MATTERMOST_TOKEN ? ws.send({ event: "hello" }) : ws.close(1008));
      return;
    }
    ws.on = (m) => {
      if (m.op === 2) ws.send({ op: 0, t: "READY", s: 1, d: { session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${port()}/discord-resume`, user: { id: "900" } } });
      if (m.op === 6) ws.send({ op: 0, t: "RESUMED", s: 9, d: {} });
      if (m.op === 1) ws.send({ op: 11 });
    };
    ws.send({ op: 10, d: { heartbeat_interval: 60_000 } });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = () => (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port()}`;
  const push = (u: object) => { updates.push({ update_id: nextUpdate++, ...u }); wake(); };
  const live = () => state.sockets.filter((s) => s.open).at(-1)!;
  return {
    api: { telegram: `${base}/telegram`, discord: `${base}/discord`, slack: `${base}/slack` }, calls, state,
    /** The addresses a learner would type for a server of their own. */
    servers: { matrix: `${base}/matrix`, mattermost: `${base}/mattermost` },
    /** Someone writes in a chat app. */
    telegram: (text: string, user = 7, more: object = {}) => push({ message: { chat: { id: user, type: "private" }, from: { id: user, first_name: "Sam" }, text, ...more } }),
    press: (data: string, user = 7) => push({ callback_query: { id: "q", data, from: { id: user, first_name: "Sam" }, message: { chat: { id: user, type: "private" } } } }),
    discord: (t: string, d: object) => live().send({ op: 0, t, s: 5, d }),
    slack: (type: string, payload: object) => live().send({ envelope_id: randomUUID(), type, payload }),
    matrix: (text: string, room = "!dm:home.test", sender = "@sam:home.test", content: object = {}) => { rooms.push({ join: { [room]: { timeline: { events: [{ type: "m.room.message", sender, content: { msgtype: "m.text", body: text, ...content } }] } } }, invite: {} }); wakeMatrix(); },
    matrixInvite: (room: string) => { rooms.push({ join: {}, invite: { [room]: {} } }); wakeMatrix(); },
    mattermost: (text: string, user = "u7", data: object = {}) => live().send({ event: "posted", data: { channel_type: "D", sender_name: "@sam", post: JSON.stringify({ user_id: user, channel_id: "dm1", message: text }), ...data } }),
    live,
    /** What an app was asked to send, as text. */
    sent: (app: string) => calls.filter((c) => c.app === app && /sendMessage$|\/messages$|postMessage$|\/send\/m\.room\.message\/|^POST posts$/.test(c.method)).map((c) => (c.body.text ?? c.body.content ?? c.body.body ?? c.body.message) as string),
    close: () => new Promise<void>((r) => { server.closeAllConnections(); for (const s of state.sockets) if (s.open) s.close(); server.close(() => r()); }),
  };
}
