// Spec section 54: each agent has its own tools, and its own account. Everything runs against local stand-ins:
// no test here signs in to a real service.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName, type Cipher } from "../electron/workforceStore";
import type { WorkforceState } from "../shared/bridge";
import { emptyData } from "../shared/planner";
import {
  ACCOUNTS_INTRO, NOBODY_SIGNED_IN, NOT_SIGNED_IN, TYPE_NAME_FIRST, accountState, accountWay, accountsText, addressIn, askLabel, cleanAccounts, connectionKey, ownSecret, readCheck, readMark, readSignIn,
  signInMark, signInSteps, signInTools, wrongAccount,
} from "../shared/workforce/agentAccounts";
import { Engine } from "../shared/workforce/engine";
import { GALLERY, galleryItem, readyToAdd } from "../shared/workforce/gallery";
import { applyOp } from "../shared/workforce/ops";
import { isProgram, parseCommand, parseEnv } from "../shared/workforce/program";
import { systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newConnector, newMember, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Connector, Member, Team } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Seen } from "./stub";

const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(`enc:${Buffer.from(t).toString("hex")}`), decrypt: (d) => Buffer.from(d.toString().slice(4), "hex").toString() };
const STUB = fileURLToPath(new URL("./programStub.mjs", import.meta.url));
const cleanUp: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanUp.splice(0)) await f(); });

const connector = (name: string, url: string, id: string): Connector => ({ ...newConnector(), id, name, url });
const gmail = connector("Gmail", "https://gmailmcp.googleapis.com/mcp/v1self", "c1");
const microsoft = connector("Microsoft 365", "account:Microsoft 365", "c2");
const agent = (name: string, patch: Partial<Member> = {}) => newMember("agent", { name, ...patch });
const isAgent = (req: Seen, name: string) => systemOf(req).startsWith(`You are ${name},`);

describe("the accounts an agent keeps", () => {
  it("keeps a trimmed name for a connector the agent has, and nothing else", () => {
    const ming = agent("Ming", { connectorIds: ["c1", "c2"] });
    const raw = { c1: "  sales@kopi.example ", c2: "x", c9: "y", c1b: 5 };
    expect(cleanAccounts(raw, ming, [gmail, microsoft])).toEqual({ c1: "sales@kopi.example" });
    expect(cleanAccounts({ c1: "a".repeat(130) }, ming, [gmail])!.c1).toHaveLength(120);
    expect(cleanAccounts(raw, { ...ming, kind: "human" }, [gmail, microsoft])).toBeUndefined();
    expect(cleanAccounts({ c1: "  " }, ming, [gmail])).toBeUndefined();
    // In the team file: the cleaned names, and no field at all when there is none.
    const team = (accounts: unknown): Team => readTeam(JSON.parse(serializeTeam({ ...emptyTeam(), connectors: [gmail, microsoft], members: [{ ...ming, accounts } as Member] })));
    expect(team(raw).members[0].accounts).toEqual({ c1: "sales@kopi.example" });
    expect("accounts" in team({ c1: "  " }).members[0]).toBe(false);
    expect(serializeTeam(team({ c1: "  " }))).not.toContain('"accounts"');
  });
  it("lets an entry go with the connector: taken from the agent, or deleted", () => {
    const ming = agent("Ming", { connectorIds: ["c1"], accounts: { c1: "sales@kopi.example" } });
    const team: Team = { ...emptyTeam(), connectors: [gmail], members: [newMember("human", { name: "Ceo" }), ming] };
    const after = (r: ReturnType<typeof applyOp>) => (r.ok ? r.team.members.find((m) => m.id === ming.id)!.accounts : "failed");
    expect(after(applyOp(team, { type: "member.save", member: ming }))).toEqual({ c1: "sales@kopi.example" });
    expect(after(applyOp(team, { type: "member.save", member: { ...ming, connectorIds: [] } }))).toBeUndefined();
    expect(after(applyOp(team, { type: "connector.delete", id: "c1" }))).toBeUndefined();
    // A connector that became one of an AI account takes no account of its own.
    expect(after(applyOp(team, { type: "connector.save", connector: { ...gmail, url: "account:Gmail" } }))).toBeUndefined();
  });
  it("sets and takes away one account, and gives the agent the connector with it", () => {
    const ming = agent("Ming");
    const ceo = newMember("human", { name: "Ceo" });
    const team: Team = { ...emptyTeam(), connectors: [gmail, microsoft], members: [ceo, ming] };
    const set = applyOp(team, { type: "member.account", id: ming.id, connectorId: "c1", account: " Sales <sales@kopi.example> " });
    const saved = set.ok ? set.team.members[1] : ming;
    expect([saved.connectorIds, saved.accounts]).toEqual([["c1"], { c1: "Sales <sales@kopi.example>" }]);
    const gone = set.ok && applyOp(set.team, { type: "member.account", id: ming.id, connectorId: "c1", account: null });
    expect(gone && gone.ok && [gone.team.members[1].connectorIds, gone.team.members[1].accounts]).toEqual([["c1"], undefined]);
    for (const [id, c] of [[ceo.id, "c1"], [ming.id, "c2"], [ming.id, "nope"], ["nobody", "c1"]]) expect(applyOp(team, { type: "member.account", id, connectorId: c, account: "x" }).ok, `${id} ${c}`).toBe(false);
  });
  it("says in the prompt which accounts are the agent's own, before the part about the CEO", () => {
    const ming = agent("Ming", { connectorIds: ["c1"], accounts: { c1: "sales@kopi.example" } });
    const team: Team = { ...emptyTeam(), connectors: [gmail], members: [newMember("human", { name: "Dana", role: "CEO" }), ming] };
    const text = systemPrompt(team, ming, new Date("2026-12-31T02:00:00Z"));
    expect(text).toContain(`## Your accounts\n${ACCOUNTS_INTRO}\n- Gmail: sales@kopi.example`);
    expect(ACCOUNTS_INTRO).toBe("These accounts are your own. Work from them as yourself: send from this address, and never from a colleague's.");
    expect(text.indexOf("## Your accounts")).toBeLessThan(text.indexOf("Dana"));
    // Switched off for the agent, switched off in the company, or no account: no such part.
    expect(accountsText({ ...ming, connectorIds: [] }, [gmail])).toBe("");
    expect(accountsText(ming, [{ ...gmail, enabled: false }])).toBe("");
    expect(systemPrompt(team, { ...ming, accounts: undefined }, new Date())).not.toContain("## Your accounts");
  });
});

describe("which account an agent uses in a task", () => {
  /** Mail as a stand-in program: every connection the engine opens is one call of `program`. */
  function mail() {
    const opened: (string | undefined)[] = [], asked: string[] = [];
    const source = { listTools: async () => [{ name: "search", description: "", inputSchema: { type: "object" }, readOnly: true }, { name: "create_draft", description: "", inputSchema: { type: "object" }, readOnly: false }], callTool: async (name: string) => ({ text: `${name} done`, isError: false }) };
    return { opened, asked, patch: { program: (_c: Connector, memberId?: string) => (opened.push(memberId), source), ask: async (a: { connector: string }) => (asked.push(a.connector), "yes" as const) } };
  }
  const box = connector("Gmail", "mac://mail", "c1");

  it("uses the agent's own account and no other, and asks nothing of the company's when it is not on this device", async () => {
    const { team, atlas } = trio();
    const ming = { ...atlas, name: "Ming", connectorIds: ["c1"], accounts: { c1: "sales@kopi.example" } };
    const model = await serve((req) => ({ json: toolMessages(req).length ? say("Done.") : req.body.tools.some((t: any) => t.function.name === "gmail__create_draft") ? toolCall("gmail__create_draft", {}) : say("No mail here.") }));
    cleanUp.push(() => model.close());
    const start = (here: boolean) => {
      const m = mail();
      // The company is signed in, and the agent's AI account has Gmail too: neither may stand in.
      const host = fakeHost({ ...team, connectors: [box], members: [ming] }, model.url, { ...m.patch, hasOwnAccount: () => here, ownConnected: () => true, accounts: async () => ({ "claude-code": { items: [{ name: "Gmail", key: "claude_ai_Gmail" }], others: [] } }) as never });
      return new Engine(host).start(ming.id, "Write to the client", "task").done.then((run) => ({ run, ...m }));
    };
    const own = await start(true);
    expect(own.opened).toEqual([ming.id]);
    expect(own.asked).toEqual(["Gmail (sales@kopi.example)"]);
    expect(own.run.steps.map((s) => s.title)).toEqual(["Waits for your yes: Gmail (sales@kopi.example), create_draft", "gmail__create_draft"]);

    const away = await start(false);
    expect(away.opened).toEqual([]);
    expect(away.run.steps[0]).toMatchObject({ title: 'Connector "Gmail" needs a sign-in', detail: "Sign in as sales@kopi.example for Ming: open the agent, then Tools ▸ Gmail." });
    expect(model.seen.at(-1)!.body.tools.map((t: any) => t.function.name).filter((n: string) => n.startsWith("gmail"))).toEqual([]);
    expect(away.run.output).toBe("No mail here.");
  });
  it("gives every account its own connection in one task, and agents without one a shared one", async () => {
    const { team, atlas, nova, quill } = trio();
    const model = await serve((req) => {
      if (!isAgent(req, "Atlas")) return { json: toolMessages(req).length ? say("Searched.") : toolCall("gmail__search", {}) };
      const done = toolMessages(req).length;
      return { json: done === 0 ? toolCall("delegate_task", { to: nova.id, task: "Search" }) : done === 1 ? toolCall("delegate_task", { to: quill.id, task: "Search" }) : say("Both searched.") };
    });
    cleanUp.push(() => model.close());
    const run = async (accounts: boolean) => {
      const m = mail();
      const members = [atlas, ...[nova, quill].map((x) => ({ ...x, connectorIds: ["c1"], ...(accounts ? { accounts: { c1: `${x.name.toLowerCase()}@kopi.example` } } : {}) }))];
      const done = await new Engine(fakeHost({ ...team, connectors: [box], members }, model.url, { ...m.patch, hasOwnAccount: () => true })).start(atlas.id, "Ask both", "task").done;
      expect(done.output).toBe("Both searched.");
      return m.opened;
    };
    expect(await run(true)).toEqual([nova.id, quill.id]);
    expect(await run(false)).toEqual([undefined]);
    expect([connectionKey("c1"), connectionKey("c1", "m1")]).toEqual(["c1", "c1:m1"]);
    expect([askLabel("Gmail", "sales@kopi.example"), askLabel("Gmail", null)]).toEqual(["Gmail (sales@kopi.example)", "Gmail"]);
  });
});

describe("a program that signs in by itself", () => {
  const CODE = '{"error":"device_code_required","message":"To sign in, use a web browser to open the page https://login.microsoft.com/device and enter the code C3DMCHRKJ to authenticate."}';
  it("reads the link and the code, who is signed in, and whether that is the account", () => {
    expect(readSignIn(CODE)).toMatchObject({ signedIn: false, link: "https://login.microsoft.com/device", code: "C3DMCHRKJ" });
    expect(readSignIn('{"status":"Already logged in","success":true}')).toEqual({ signedIn: true });
    expect(readSignIn("Go to https://example.com/x. and type the code AB12CD.")).toMatchObject({ link: "https://example.com/x", code: "AB12CD" });
    expect(readSignIn("nothing useful")).toMatchObject({ signedIn: false, link: "", code: "" });
    expect(signInSteps("https://login.microsoft.com/device", "C3DMCHRKJ", "x")).toBe("Open https://login.microsoft.com/device and type the code C3DMCHRKJ. Then press Check.");
    expect(readCheck('{"success":true,"message":"Login successful","userData":{"displayName":"Sales","userPrincipalName":"sales@kopi.example"}}')).toEqual({ who: "sales@kopi.example" });
    expect(readCheck('{"success":true,"userData":{"displayName":"Sales"}}')).toEqual({ who: "Sales" });
    expect(readCheck('{"success":false,"message":"Login failed: No valid token found"}')).toBeNull();
    expect(readCheck("not json")).toBeNull();
    expect(wrongAccount("sales@kopi.example", "Sales@Kopi.example")).toBeNull();
    expect(wrongAccount("sales@kopi.example", "finance@kopi.example")).toBe("Signed in as sales@kopi.example, but this account is finance@kopi.example. Sign in again as finance@kopi.example, or change the account's name.");
    expect(wrongAccount("sales@kopi.example", "Sales desk")).toBeNull();
    expect(wrongAccount("sales@kopi.example", null)).toBeNull();
    expect([addressIn("Sales <sales@kopi.example>"), addressIn(" sales@kopi.example "), addressIn("Sales desk")]).toEqual(["sales@kopi.example", "sales@kopi.example", ""]);
    // What is kept is who and for which address, never a token.
    expect(readMark(signInMark("mac://outlook", "sales@kopi.example"))).toEqual({ url: "mac://outlook", who: "sales@kopi.example" });
    expect(readMark('{"url":"mac://outlook","accessToken":"t"}')).toBeNull();
  });
  it("offers Resend, Microsoft Outlook and Microsoft SharePoint, email first", () => {
    const notion = [{ url: "https://mcp.notion.com/mcp" }];
    expect(readyToAdd(notion).slice(0, 4).map((g) => g.name)).toEqual(["Gmail", "Resend", "Microsoft Outlook", "Google Calendar"]);
    expect(readyToAdd(notion).some((g) => g.name === "Notion")).toBe(false);
    expect(readyToAdd(GALLERY)).toEqual([]);
    const [resend, outlook, sharepoint] = ["https://mcp.resend.com/mcp", "mac://outlook", "mac://sharepoint"].map((url) => galleryItem(url)!);
    expect([resend.name, resend.connect, outlook.name, sharepoint.name]).toEqual(["Resend", "browser", "Microsoft Outlook", "Microsoft SharePoint"]);
    expect(parseCommand(outlook.command!).argv).toEqual(["npx", "-y", "@softeria/ms-365-mcp-server@0.209.1", "--preset", "outlook"]);
    expect(parseCommand(sharepoint.command!).argv).toEqual(["npx", "-y", "@softeria/ms-365-mcp-server@0.209.1", "--org-mode", "--enabled-tools", "sharepoint|site|login|logout"]);
    expect(parseEnv(outlook.env!)).toEqual({ MS365_MCP_TENANT_ID: "" });
    // The program is never told which account to expect: it would refuse to start before the first sign-in.
    expect(JSON.stringify([outlook, sharepoint])).not.toContain("EXPECTED_USERNAME");
    expect(signInTools(outlook)).toEqual(["login", "verify-login", "logout", "list-accounts", "select-account", "remove-account"]);
    expect(signInTools(resend)).toEqual([]);
    expect([gmail, resend, { url: "https://mcp.example.com/mcp" }, galleryItem("https://api.githubcopilot.com/mcp/")!, galleryItem("https://mcp.firecrawl.dev/v2/mcp")!, outlook, { url: "mac://room" }, microsoft].map(accountWay))
      .toEqual(["google", "browser", "browser", "token", "token", "program-sign-in", "program", "none"]);
    expect([isProgram(outlook.url), isProgram(resend.url)]).toEqual([true, false]);
  });

  function setUp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
    const store = new WorkforceStore(dir, cipher);
    store.load();
    let planner = emptyData();
    const last: Partial<WorkforceState> = {};
    const opened: string[] = [];
    const host = new WorkforceHost({ store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch, openBrowser: async (url) => void opened.push(url), appVersion: "0", deviceName: "test", warning: null, send: (p) => void Object.assign(last, p) });
    cleanUp.push(() => host.stop(), () => fs.rmSync(dir, { recursive: true, force: true }));
    const { team, atlas, nova } = trio();
    const outlook = connector("Microsoft Outlook", "mac://outlook", "out1");
    store.setTeam({ ...team, members: [newMember("human", { name: "Dana" }), ...team.members], connectors: [outlook] });
    expect(host.setProgram(outlook.id, `"${process.execPath}" "${STUB}" signin`).ok).toBe(true);
    /** As the Microsoft page does once the code is typed: somebody is signed in. */
    const finish = (user: string, memberId?: string) => fs.writeFileSync(path.join(store.accountDir(outlook.id, memberId), "token-cache.json"), JSON.stringify({ user }));
    const folder = (memberId?: string) => path.join(dir, "connector-accounts", outlook.id, memberId ?? "company");
    return { dir, store, host, last, opened, outlook, ming: atlas, hui: nova, finish, folder };
  }

  it("signs the company in with a link and a code, and keeps who it is", async () => {
    const s = setUp();
    expect(await s.host.programSignIn("nope")).toEqual({ ok: false, error: "Save the connector first." });
    expect(await s.host.programSignIn(s.outlook.id)).toEqual({ ok: true, value: { link: "https://login.microsoft.com/device", code: "C3DMCHRKJ", text: expect.stringContaining("enter the code C3DMCHRKJ") } });
    expect(s.opened).toEqual(["https://login.microsoft.com/device"]);
    expect(await s.host.programCheck(s.outlook.id)).toEqual({ ok: false, error: NOBODY_SIGNED_IN });
    expect(s.store.secretNames()).toEqual([]);
    s.finish("owner@kopi.example");
    expect(await s.host.programCheck(s.outlook.id)).toEqual({ ok: true, value: { who: "owner@kopi.example" } });
    expect(readMark(s.store.getSecret(secretName.signIn(s.outlook.id)))).toEqual({ url: "mac://outlook", who: "owner@kopi.example" });
    expect(s.last.secrets).toEqual([`signin:${s.outlook.id}`]);
    // Signed in already: the same button says who.
    expect(await s.host.programSignIn(s.outlook.id)).toEqual({ ok: true, value: { who: "owner@kopi.example" } });
    // An agent never gets the program's own sign-in tools.
    expect(await s.host.testConnector(s.outlook)).toEqual({ ok: true, value: { tools: ["look", "change"] } });
    expect((await s.host.signOut(s.outlook.id)).ok).toBe(true);
    expect([s.store.secretNames(), fs.existsSync(s.folder())]).toEqual([[], false]);
    expect(await s.host.programCheck(s.outlook.id)).toEqual({ ok: false, error: NOBODY_SIGNED_IN });
  });
  it("keeps an agent's own sign-in in a folder of its own, and only when it is that account", async () => {
    const s = setUp();
    const edit = (id: string, account: string | null) => s.host.edit({ type: "member.account", id, connectorId: s.outlook.id, account });
    // An account that does not exist yet has nothing to sign in to.
    expect(await s.host.programSignIn(s.outlook.id, s.ming.id)).toEqual({ ok: false, error: TYPE_NAME_FIRST });
    expect(await s.host.programSignIn(s.outlook.id, "nobody")).toEqual({ ok: false, error: "Save the agent first." });
    expect(edit(s.ming.id, "sales@kopi.example").ok && edit(s.hui.id, "Finance desk").ok).toBe(true);
    expect(await s.host.programSignIn(s.outlook.id, s.ming.id)).toMatchObject({ ok: true, value: { code: "C3DMCHRKJ" } });

    // Somebody else signed in for Ming: nothing is kept, and the program forgets them.
    s.finish("finance@kopi.example", s.ming.id);
    expect(await s.host.programCheck(s.outlook.id, s.ming.id)).toEqual({ ok: false, error: "Signed in as finance@kopi.example, but this account is sales@kopi.example. Sign in again as sales@kopi.example, or change the account's name." });
    expect([s.store.secretNames(), fs.existsSync(s.folder(s.ming.id))]).toEqual([[], false]);

    s.finish("Sales@Kopi.example", s.ming.id);
    expect(await s.host.programCheck(s.outlook.id, s.ming.id)).toEqual({ ok: true, value: { who: "Sales@Kopi.example" } });
    // A name without an address is not compared.
    s.finish("anyone@kopi.example", s.hui.id);
    expect(await s.host.programCheck(s.outlook.id, s.hui.id)).toMatchObject({ ok: true });
    expect(s.store.secretNames()).toEqual([ownSecret.signIn(s.outlook.id, s.hui.id), ownSecret.signIn(s.outlook.id, s.ming.id)].sort());
    expect(accountState(s.store.secretNames(), s.outlook.id, s.ming.id)).toBe("Signed in");
    expect(accountState(s.store.secretNames(), s.outlook.id, "other") ?? NOT_SIGNED_IN).toBe("Not signed in on this computer");
    // Each has its own program with its own files; the company's is a third, and nobody is signed in there.
    const engine = (s.host as any).engine.host;
    const seen = async (memberId?: string) => JSON.parse((await engine.program(s.outlook, memberId).callTool("look", {})).text);
    const [a, b, c] = [await seen(s.ming.id), await seen(s.hui.id), await seen()];
    expect([a.cache, b.cache, c.cache]).toEqual([s.ming.id, s.hui.id, "company"].map((x) => path.join(s.dir, "connector-accounts", s.outlook.id, x, "token-cache.json")));
    expect(new Set([a.pid, b.pid, c.pid]).size).toBe(3);
    // Never through the system keychain, which every copy of the program would share.
    expect([a.keytar, c.keytar]).toEqual(["0", "0"]);
    expect([engine.hasOwnAccount(s.outlook, s.ming.id), engine.hasOwnAccount(s.outlook, "other"), engine.programSignedIn(s.outlook), engine.programSignedIn(s.outlook, s.hui.id)]).toEqual([true, false, false, true]);
    // Nothing of it is in the team file, and no token is in the app's own storage.
    expect(s.host.exportText()).toContain('"accounts"');
    expect(s.host.exportText()).not.toMatch(/token-cache|connector-accounts/);
    expect(parseTeam(s.host.exportText()).members.find((m) => m.id === s.ming.id)!.accounts).toEqual({ [s.outlook.id]: "sales@kopi.example" });

    // The company's account takes Ming's own away: its entry, its sign-in and its files. Hui's stay.
    expect(edit(s.ming.id, null).ok).toBe(true);
    expect([s.store.secretNames(), fs.existsSync(s.folder(s.ming.id)), fs.existsSync(s.folder(s.hui.id))]).toEqual([[ownSecret.signIn(s.outlook.id, s.hui.id)], false, true]);
    await expect.poll(() => { try { process.kill(a.pid, 0); return true; } catch { return false; } }, { timeout: 5000 }).toBe(false);
    // And everything goes with the connector.
    expect(s.host.edit({ type: "connector.delete", id: s.outlook.id }).ok).toBe(true);
    expect([s.store.secretNames(), fs.existsSync(path.join(s.dir, "connector-accounts", s.outlook.id))]).toEqual([[], false]);
  });
  it("gives an agent the connector only once somebody is signed in", async () => {
    const s = setUp();
    const model = await serve((req) => ({ json: say(req.body.tools.map((t: any) => t.function.name).filter((n: string) => n.startsWith("microsoft")).join(",") || "none") }));
    cleanUp.push(() => model.close());
    s.store.setDevice({ consent: true, baseUrls: { openai: `${model.url}/v1` } });
    s.store.setSecret(secretName.provider("openai"), "sk-test");
    // As saved: the agent reports to the CEO.
    expect(s.host.edit({ type: "member.save", member: { ...s.store.team.members.find((m) => m.id === s.ming.id)!, connectorIds: [s.outlook.id] } }).ok).toBe(true);
    const run = async () => {
      const started = s.host.run(s.ming.id, "Read the mail");
      const find = () => s.store.runs.find((r) => started.ok && r.id === started.value)!;
      await expect.poll(() => find().status, { timeout: 8000 }).not.toBe("running");
      return find();
    };
    const before = await run();
    expect([before.steps[0].title, before.output]).toEqual(['Connector "Microsoft Outlook" needs a sign-in', "none"]);
    s.finish("owner@kopi.example");
    expect((await s.host.programCheck(s.outlook.id)).ok).toBe(true);
    expect((await run()).output).toBe("microsoft_outlook__look,microsoft_outlook__change");
    // With an account of its own that is not signed in here, the company's does not stand in.
    s.host.edit({ type: "member.account", id: s.ming.id, connectorId: s.outlook.id, account: "sales@kopi.example" });
    const own = await run();
    expect([own.steps[0].title, own.steps[0].detail, own.output]).toEqual(['Connector "Microsoft Outlook" needs a sign-in', "Sign in as sales@kopi.example for Atlas: open the agent, then Tools ▸ Microsoft Outlook.", "none"]);
  });
});

describe("a key of an agent's own", () => {
  it("is kept for one agent and one connector, used in place of the company's, and goes with the account", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));
    const store = new WorkforceStore(dir, cipher);
    store.load();
    let planner = emptyData();
    const seen: string[] = [];
    // Stands in for Resend: it lists its tools to whoever brings a key, and says whose key it was.
    const web = (async (_input: string, init: RequestInit = {}) => {
      const body = JSON.parse(String(init.body));
      seen.push(new Headers(init.headers).get("authorization") ?? "");
      if (body.id === undefined) return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: "2.0", id: body.id, result: body.method === "initialize" ? { protocolVersion: "2025-06-18" } : { tools: [{ name: "send-email" }] } });
    }) as unknown as typeof fetch;
    const host = new WorkforceHost({ store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch: web, openBrowser: async () => {}, appVersion: "0", deviceName: "test", warning: null, send: () => {} });
    cleanUp.push(() => host.stop(), () => fs.rmSync(dir, { recursive: true, force: true }));
    const { team, atlas: ming, nova: hui } = trio();
    const resend = connector("Resend", "https://mcp.resend.com/mcp", "res1");
    store.setTeam({ ...team, members: [newMember("human", { name: "Dana" }), ...team.members], connectors: [resend] });
    const own = ownSecret.key(resend.id, ming.id);
    expect(own).toBe(`connector:res1:${ming.id}`);

    // No account yet: no key is kept for it.
    expect(host.setSecret(own, "re_ming_key")).toEqual({ ok: false, error: TYPE_NAME_FIRST });
    expect(host.setSecret(`connector:res1:nobody`, "x")).toEqual({ ok: false, error: "Save the agent first." });
    expect(host.setSecret(ownSecret.env(resend.id, ming.id), "A=b").ok).toBe(false);
    expect(host.edit({ type: "member.account", id: ming.id, connectorId: resend.id, account: "Sales <sales@kopi.example>" }).ok).toBe(true);
    expect(host.setSecret(secretName.connector(resend.id), "re_company_key").ok && host.setSecret(own, " re_ming_key ").ok).toBe(true);
    expect(store.secretNames()).toEqual([secretName.connector(resend.id), own]);
    expect(accountState(store.secretNames(), resend.id, ming.id)).toBe("Key set");

    // Ming's connection carries Ming's key, Hui's the company's.
    const engine = (host as any).engine.host;
    expect([engine.connectorToken(resend, ming.id), engine.connectorToken(resend, hui.id) instanceof Function, engine.connectorToken(resend)]).toEqual(["re_ming_key", true, "re_company_key"]);
    expect([engine.hasOwnAccount(resend, ming.id), engine.hasOwnAccount(resend, hui.id)]).toEqual([true, false]);
    expect(await host.testConnector({ ...resend, memberId: ming.id })).toEqual({ ok: true, value: { tools: ["send-email"] } });
    expect(seen.at(-1)).toBe("Bearer re_ming_key");
    expect(await host.testConnector({ ...resend, memberId: hui.id })).toEqual({ ok: false, error: TYPE_NAME_FIRST });
    // On disk it is encrypted, and it is in no team file.
    const files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join();
    expect(files + host.exportText()).not.toMatch(/re_ming_key|re_company_key/);

    // Taking the connector from the agent takes the account and its key; the company's key stays.
    const saved = store.team.members.find((m) => m.id === ming.id)!;
    expect(host.edit({ type: "member.save", member: { ...saved, connectorIds: [] } }).ok).toBe(true);
    expect(store.secretNames()).toEqual([secretName.connector(resend.id)]);
    // And an agent that is terminated takes its own.
    host.edit({ type: "member.account", id: hui.id, connectorId: resend.id, account: "finance@kopi.example" });
    expect(host.setSecret(ownSecret.key(resend.id, hui.id), "re_hui_key").ok).toBe(true);
    expect(host.edit({ type: "member.delete", id: hui.id }).ok).toBe(true);
    expect(store.secretNames()).toEqual([secretName.connector(resend.id)]);
  });
});
