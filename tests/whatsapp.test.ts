// The WhatsApp link against a stand-in for the library. No number is linked and WhatsApp is never contacted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { digits, whatsAppBridge } from "../electron/whatsappBridge";
import { phoneNumbers, toWhatsApp } from "../shared/workforce/channels";
import { LINKED, fakeWhatsApp, jid } from "./whatsappStub";

const cleanup: (() => unknown)[] = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });
const until = async (probe: () => unknown, what = "it") => {
  for (let i = 0; i < 300; i++) {
    if (probe()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`Waited too long for ${what}`);
};

async function linked(allow: { own?: boolean; numbers?: string[] } = { own: true }) {
  const fake = fakeWhatsApp(), said: any[] = [], exits: number[] = [];
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "whatsapp-")), "auth");
  cleanup.push(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));
  const bridge = whatsAppBridge(fake.lib, folder, (m) => said.push(m), { exit: (code) => exits.push(code), second: 2 });
  await bridge.request({ op: "allow", ...allow });
  void bridge.start();
  await until(() => fake.sockets.length === 1, "the library to start");
  return { fake, said, exits, folder, bridge, messages: () => said.filter((m) => m.event === "message") };
}

describe("the WhatsApp link", () => {
  it("links like WhatsApp Web: a code to scan, then the number, with nothing kept of other chats", async () => {
    const t = await linked();
    expect(fs.statSync(t.folder).isDirectory()).toBe(true);
    if (process.platform !== "win32") expect(fs.statSync(t.folder).mode & 0o777).toBe(0o700);
    expect(t.fake.last().config).toMatchObject({ browser: ["LahLah OPC", "Desktop", "1.0"], syncFullHistory: false, markOnlineOnConnect: false, emitOwnEvents: false, version: [2, 3000, 7] });
    expect(t.fake.last().config.logger.level).toBe("silent");
    expect(t.fake.last().config.logger.child({})).toBe(t.fake.last().config.logger);
    t.fake.qr("2@abc");
    t.fake.open();
    expect(t.said).toEqual([{ event: "qr", qr: "2@abc" }, { event: "open", number: LINKED }]);
    expect(fs.existsSync(path.join(t.folder, "creds.json"))).toBe(true);
    expect([digits("6591230000:12@s.whatsapp.net"), digits("111@lid"), digits(undefined)]).toEqual([LINKED, "111", ""]);
  });

  it("with the owner's own chat, takes only what the owner writes to themselves", async () => {
    const t = await linked({ own: true, numbers: ["6590000007"] });
    t.fake.open();
    t.fake.message("to myself", { remoteJid: jid(LINKED), fromMe: true }, { type: "append" });
    t.fake.message("to myself, by WhatsApp's own id", { remoteJid: "111222333@lid", fromMe: true });
    t.fake.message("my answer to a friend", { remoteJid: jid("6588888888"), fromMe: true });
    t.fake.message("a stranger", { remoteJid: jid("6599999999") });
    t.fake.message("a group", { remoteJid: "12345-678@g.us", fromMe: true });
    t.fake.message("a status", { remoteJid: "status@broadcast" });
    expect(t.messages()).toEqual([{ event: "message", from: LINKED, self: true, text: "to myself" }, { event: "message", from: LINKED, self: true, text: "to myself, by WhatsApp's own id" }]);
  });

  it("with another number, takes only what an allowed number writes", async () => {
    const t = await linked({ own: false, numbers: ["6590000007"] });
    t.fake.open();
    t.fake.message("hello", { remoteJid: jid("6590000007") });
    t.fake.message("by its other id", { remoteJid: "999@lid", remoteJidAlt: jid("6590000007") });
    t.fake.message("a stranger", { remoteJid: jid("6599999999") });
    t.fake.message("a stranger by an id only", { remoteJid: "998@lid" });
    t.fake.message("to myself", { remoteJid: jid(LINKED), fromMe: true });
    expect(t.messages().map((m) => [m.from, m.self, m.text])).toEqual([["6590000007", false, "hello"], ["6590000007", false, "by its other id"]]);
    // Who may write changes while it runs.
    await t.bridge.request({ op: "allow", own: false, numbers: [] });
    t.fake.message("again", { remoteJid: jid("6590000007") });
    expect(t.messages().length).toBe(2);
  });

  it("drops what is old, what it saw before and what is no message, and says that a picture is not text", async () => {
    const t = await linked();
    t.fake.open();
    const mine = { remoteJid: jid(LINKED), fromMe: true };
    t.fake.message("old", mine, { at: Math.floor(Date.now() / 1000) - 3600 });
    t.fake.message("history", mine, { type: "prepend" });
    t.fake.message("once", { ...mine, id: "SAME" });
    t.fake.message("once", { ...mine, id: "SAME" });
    t.fake.message(null, mine);
    t.fake.last().emit("messages.upsert", { type: "notify", messages: [{ key: { id: "E1", ...mine }, messageTimestamp: Date.now() / 1000, message: { reactionMessage: {} } }, { key: { id: "E2", ...mine } }] });
    expect(t.messages().map((m) => m.text)).toEqual(["once", ""]);
  });

  it("sends to a number only, and never answers its own message", async () => {
    const t = await linked();
    await t.bridge.request({ op: "send", id: 1, to: LINKED, text: "too early" });
    t.fake.open();
    await t.bridge.request({ op: "send", id: 2, to: LINKED, text: "*Nova*\nHello." });
    await t.bridge.request({ op: "send", id: 3, to: "12345-678@g.us", text: "to a group" });
    await t.bridge.request({ op: "typing", to: LINKED });
    expect(t.said.filter((m) => m.id)).toEqual([{ id: 1, problem: "WhatsApp is not connected." }, { id: 2 }, { id: 3, problem: "That is not a WhatsApp number." }]);
    expect([t.fake.state.sent, t.fake.state.typing]).toEqual([[{ to: jid(LINKED), text: "*Nova*\nHello.", id: "OUT1" }], [jid(LINKED)]]);
    // What it sent comes back as a message of the owner to themselves.
    t.fake.message("*Nova*\nHello.", { remoteJid: jid(LINKED), fromMe: true, id: "OUT1" }, { type: "append" });
    expect(t.messages()).toEqual([]);
  });

  it("goes on after the restart WhatsApp asks for, waits when the network is away, and ends when the phone removes the device", async () => {
    const t = await linked();
    t.fake.open();
    t.fake.close(515);
    await until(() => t.fake.sockets.length === 2, "the restart");
    t.fake.sockets[0].emit("connection.update", { qr: "from the old line" });
    t.fake.close(408);
    await until(() => t.fake.sockets.length === 3, "another try");
    expect(t.said.map((m) => m.event)).toEqual(["open", "waiting", "waiting"]);
    t.fake.close(401);
    expect([t.said.at(-1), t.exits, fs.existsSync(t.folder)]).toEqual([{ event: "loggedOut" }, [0], false]);
  });

  it("on Disconnect, tells WhatsApp to remove this device", async () => {
    const t = await linked();
    t.fake.open();
    await t.bridge.request({ op: "logout" });
    expect([t.fake.state.loggedOut, t.said.at(-1), t.exits, fs.existsSync(t.folder)]).toEqual([1, { event: "loggedOut" }, [0], false]);
    t.fake.qr("after the end");
    expect(t.said.at(-1)).toEqual({ event: "loggedOut" });
  });
});

describe("text for WhatsApp", () => {
  it("turns Markdown into WhatsApp's marks and leaves code as it is", () => {
    expect(toWhatsApp("# Plan\n- **a** <b>\n[x](https://x.sg)\n```js\nif (a < b) **c**\n```")).toBe("*Plan*\n• *a* <b>\nx (https://x.sg)\n```if (a < b) **c**\n```");
    expect(toWhatsApp("**Nova**\nReply *YES 1234* to allow it once, or *NO 1234*.")).toBe("*Nova*\nReply *YES 1234* to allow it once, or *NO 1234*.");
  });
  it("reads phone numbers as digits with the country code, each once", () => {
    expect(phoneNumbers(["+65 9000 0007", "6590000007", "123", 5, "", "1".repeat(16)])).toEqual(["6590000007"]);
  });
});
