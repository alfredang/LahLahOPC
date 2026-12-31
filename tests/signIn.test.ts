import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { signIn } from "../electron/signIn";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName, type Cipher } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import { Engine } from "../shared/workforce/engine";
import { McpClient } from "../shared/workforce/mcp";
import { NEEDS_TOKEN, discover, readGrant } from "../shared/workforce/mcpAuth";
import { newConnector } from "../shared/workforce/team";
import type { Connector } from "../shared/workforce/types";
import { signInServer, type SignInOptions } from "./signInStub";
import { fakeHost, say, serve, trio } from "./stub";

const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(`enc:${Buffer.from(t).toString("hex")}`), decrypt: (d) => Buffer.from(d.toString().slice(4), "hex").toString() };
const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanUp.splice(0)) await f();
});

/** The real host and store in a temporary folder. The "browser" follows the link it is given. */
async function setUp(options: SignInOptions = {}, browser: (url: string) => Promise<unknown> = (url) => fetch(url)) {
  const service = await signInServer(options);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
  const store = new WorkforceStore(dir, cipher);
  store.load();
  let planner = emptyData();
  const opened: string[] = [];
  const sent: string[][] = [];
  const host = new WorkforceHost({
    store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch, appVersion: "0", deviceName: "test", warning: null,
    openBrowser: async (url) => {
      opened.push(url);
      void browser(url).catch(() => {});
    },
    send: (patch) => patch.secrets && sent.push(patch.secrets),
  });
  const connector: Connector = { ...newConnector(), name: "Notes", url: `${service.url}/mcp` };
  expect(host.edit({ type: "connector.save", connector }).ok).toBe(true);
  cleanUp.push(() => host.stop(), () => service.close(), () => fs.rmSync(dir, { recursive: true, force: true }));
  const name = secretName.signIn(connector.id);
  return { service, dir, store, host, connector, opened, sent, name, grant: () => readGrant(store.getSecret(name)), test: (url = connector.url) => host.testConnector({ id: connector.id, url }) };
}

describe("signing in to a connector", () => {
  it("finds the sign-in, registers, signs in with PKCE and keeps one encrypted grant", async () => {
    const s = await setUp();
    expect(await s.test()).toEqual({ ok: true, value: { signIn: "This service needs you to sign in." } });
    expect(await s.host.signIn(s.connector.id)).toEqual({ ok: true, value: undefined });
    expect(await s.test()).toEqual({ ok: true, value: { tools: ["search"] } });

    const link = new URL(s.opened[0]).searchParams;
    expect([link.get("scope"), link.get("prompt"), link.get("resource")]).toEqual(["read offline_access", "consent", s.connector.url]);
    expect(link.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(s.grant()).toMatchObject({ url: s.connector.url, resource: s.connector.url, tokenEndpoint: `${s.service.url}/token`, clientId: "client-1" });
    expect(s.grant()!.expiresAt).toBeGreaterThan(Date.now() + 3_000_000);

    const { accessToken, refreshToken } = s.grant()!;
    for (const f of fs.readdirSync(s.dir)) for (const t of [accessToken, refreshToken!]) expect(fs.readFileSync(path.join(s.dir, f), "utf8")).not.toContain(t);
    expect(JSON.stringify(s.host.state()) + s.host.exportText()).not.toContain(accessToken);
    expect(s.host.state().secrets).toEqual([s.name]);
    // The page the browser returned to is closed.
    await expect(fetch(link.get("redirect_uri")!)).rejects.toThrow();
  });

  it("finds the metadata without a hint in the 401, and in the OpenID place", async () => {
    const s = await setUp({ challenge: false, openid: true });
    expect((await s.host.signIn(s.connector.id)).ok).toBe(true);
    expect(await s.test()).toMatchObject({ value: { tools: ["search"] } });
  });

  it("refuses a wrong state and keeps waiting for the right answer", async () => {
    const pages: { status: number; text: string }[] = [];
    const s = await setUp({}, async (url) => {
      const back = new URL(url).searchParams.get("redirect_uri")!;
      for (const u of [`${back}?code=stolen&state=wrong`, back.replace("/callback", "/other"), url]) {
        const r = await fetch(u);
        pages.push({ status: r.status, text: await r.text() });
      }
    });
    expect((await s.host.signIn(s.connector.id)).ok).toBe(true);
    await expect.poll(() => pages.map((p) => p.status)).toEqual([400, 404, 200]);
    expect(pages[2].text).toContain("You can close this tab");
    expect(s.service.seen.filter((r) => r.path === "/token").every((r) => r.form.code !== "stolen")).toBe(true);
  });

  it("renews once for everyone when the token runs out, and keeps the new refresh token", async () => {
    const s = await setUp();
    await s.host.signIn(s.connector.id);
    const before = s.grant()!;
    s.service.expire();
    const results = await Promise.all([s.test(), s.test(), s.test()]);
    for (const r of results) expect(r).toEqual({ ok: true, value: { tools: ["search"] } });
    expect(s.service.count("/token")).toBe(2); // the code, then one renewal
    expect(s.grant()!.refreshToken).not.toBe(before.refreshToken);
    s.service.expire();
    expect(await s.test()).toMatchObject({ ok: true }); // works only with the replaced refresh token

    // Close to its end, a token is renewed before it is refused.
    s.store.setSecret(s.name, JSON.stringify({ ...s.grant()!, expiresAt: Date.now() + 1000 }));
    const refusals = s.service.seen.filter((r) => r.path === "/mcp").length;
    expect(await s.test()).toMatchObject({ ok: true });
    expect(s.service.seen.filter((r) => r.path === "/mcp").length - refusals).toBe(3);

    s.service.end();
    expect(await s.test()).toEqual({ ok: true, value: { signIn: "This service needs you to sign in." } });
    expect(s.host.state().secrets).toEqual([]); // a sign-in the service ended is forgotten
  });

  it("never sends the sign-in to another address, and forgets it when the address changes", async () => {
    const s = await setUp();
    await s.host.signIn(s.connector.id);
    const other = await serve(() => ({ status: 401 }));
    cleanUp.push(() => other.close());
    expect(await s.test(`${other.url}/mcp`)).toEqual({ ok: false, error: NEEDS_TOKEN });
    // Even a grant left behind in the store does not follow the connector.
    const left = s.store.getSecret(s.name)!;
    s.host.edit({ type: "connector.save", connector: { ...s.connector, url: `${other.url}/mcp` } });
    expect(s.host.state().secrets).toEqual([]);
    s.store.setSecret(s.name, left);
    await s.test(`${other.url}/mcp`);
    expect(other.seen.length).toBeGreaterThan(2);
    expect(other.seen.every((r) => r.headers.authorization === undefined)).toBe(true);
  });

  it("forgets the sign-in with the connector, on sign-out, and when a token is pasted", async () => {
    const s = await setUp();
    await s.host.signIn(s.connector.id);
    s.host.setSecret(secretName.connector(s.connector.id), "pasted");
    expect(s.host.state().secrets).toEqual([secretName.connector(s.connector.id)]);
    expect(await s.test()).toEqual({ ok: true, value: { signIn: "This service did not accept the token. Paste a new one, or sign in." } });
    expect(s.service.seen.filter((r) => r.path === "/mcp").at(-1)!.authorization).toBe("Bearer pasted");
    await s.host.signIn(s.connector.id);
    expect(s.host.state().secrets).toEqual([s.name]); // and a sign-in takes the place of the token
    expect((await s.host.signOut(s.connector.id)).ok).toBe(true);
    expect(s.host.state().secrets).toEqual([]);
    await s.host.signIn(s.connector.id);
    s.host.edit({ type: "connector.delete", id: s.connector.id });
    expect(s.host.state().secrets).toEqual([]);
    expect(s.host.setSecret(s.name, "{}").ok).toBe(false); // the window cannot plant one
  });

  it("says a token is needed when the service offers no registration", async () => {
    const s = await setUp({ registration: false });
    expect(await s.test()).toEqual({ ok: false, error: NEEDS_TOKEN });
    expect(await s.host.signIn(s.connector.id)).toEqual({ ok: false, error: NEEDS_TOKEN });
    expect(s.opened).toEqual([]);
  });

  it("stops on details that do not fit: another issuer, another resource, a plain http page", async () => {
    for (const options of [{ issuer: "https://evil.example.com" }, { resource: "https://other.example.com/mcp" }, { authorizationEndpoint: "http://evil.example.com/authorize" }, { authorizationEndpoint: "file:///etc/passwd" }]) {
      const s = await setUp(options);
      expect(await s.host.signIn(s.connector.id)).toMatchObject({ ok: false, error: expect.stringContaining("do not match") });
      expect(s.opened).toEqual([]);
    }
    const mixed = await setUp({ wrongIss: true });
    expect(await mixed.host.signIn(mixed.connector.id)).toMatchObject({ ok: false, error: expect.stringContaining("do not match") });
    expect(mixed.service.count("/token")).toBe(0);
    // A server on the internet may not send the app to an address on this computer.
    const web = (async (url: string) => Response.json(url.includes("protected-resource") ? { resource: "https://mcp.example.com/mcp", authorization_servers: ["http://127.0.0.1:9"] } : {})) as unknown as typeof fetch;
    await expect(discover("https://mcp.example.com/mcp", null, web)).rejects.toThrow(/do not match/);
  });

  it("can be refused in the browser, cancelled, replaced and left alone", async () => {
    const denied = await setUp({ deny: true });
    expect(await denied.host.signIn(denied.connector.id)).toMatchObject({ ok: false, error: expect.stringContaining("not allowed") });

    const s = await setUp({}, async () => {});
    const first = s.host.signIn(s.connector.id);
    await expect.poll(() => s.opened.length).toBe(1);
    const second = s.host.signIn(s.connector.id);
    expect(await first).toEqual({ ok: false, error: "The sign-in was cancelled." });
    await expect.poll(() => s.opened.length).toBe(2);
    s.host.cancelSignIn();
    expect(await second).toEqual({ ok: false, error: "The sign-in was cancelled." });
    await expect(signIn({ url: s.connector.url, fetch, appVersion: "0", open: async () => {}, signal: new AbortController().signal, timeout: 50 })).rejects.toThrow(/within 5 minutes/);

    const third = s.host.signIn(s.connector.id);
    await expect.poll(() => s.opened.length).toBe(3);
    s.host.edit({ type: "connector.delete", id: s.connector.id });
    await fetch(s.opened[2]);
    expect(await third).toMatchObject({ ok: false, error: expect.stringContaining("was changed") });
    expect(s.host.state().secrets).toEqual([]);
  });

  it("a run says which connector needs a sign-in, and carries on", async () => {
    const service = await signInServer();
    const model = await serve(() => ({ json: say("Done without it.") }));
    cleanUp.push(() => service.close(), () => model.close());
    const notes = { ...newConnector(), name: "Notes", url: `${service.url}/mcp` };
    const { team, atlas } = trio();
    const host = fakeHost({ ...team, connectors: [notes], members: team.members.map((m) => ({ ...m, connectorIds: [notes.id] })) }, model.url);
    const run = await new Engine(host).start(atlas.id, "Look it up", "task").done;
    expect(run).toMatchObject({ status: "succeeded", output: "Done without it." });
    expect(run.steps[0]).toMatchObject({ kind: "note", title: 'Connector "Notes" needs a sign-in', detail: expect.stringContaining("Connectors page") });
  });
});

describe("common connector problems in plain words", () => {
  const failure = async (reply: Parameters<typeof serve>[0]) => {
    const stub = await serve(reply);
    cleanUp.push(() => stub.close());
    return new McpClient(stub.url, null, fetch, "4").listTools().then(() => "", (e: Error) => e.message);
  };
  it("explains a wrong address, an old server, a refusal and a broken service", async () => {
    expect(await failure(() => ({ status: 404 }))).toMatch(/^No MCP server at this address/);
    expect(await failure((r) => (r.method === "GET" ? { text: "event: endpoint\ndata: /messages\n\n", headers: { "Content-Type": "text/event-stream" } } : { status: 405 }))).toMatch(/old SSE connection/);
    expect(await failure(() => ({ text: "<html>", headers: { "Content-Type": "text/html" } }))).toMatch(/not as an MCP server/);
    expect(await failure(() => ({ status: 403 }))).toMatch(/refused access/);
    expect(await failure(() => ({ status: 503 }))).toMatch(/problem of its own/);
    const slow = (async () => { throw new DOMException("", "TimeoutError"); }) as unknown as typeof fetch;
    await expect(new McpClient("https://mcp.example.com", null, slow, "4").listTools()).rejects.toThrow(/did not answer within 20 seconds/);
  });
});
