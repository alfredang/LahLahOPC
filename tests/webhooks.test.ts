import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHookServer, type HookServer } from "../electron/hookServer";
import { newMember, newWebhook, emptyTeam } from "../shared/workforce/team";
import type { Run, Team } from "../shared/workforce/types";
import { incoming, outgoingBody, sendOutgoing, signature } from "../shared/workforce/webhooks";
import { serve } from "./stub";

/** HMAC-SHA256 written out from its definition (RFC 2104), independent of the app's createHmac call. */
function hmacByHand(key: string, message: string): string {
  const block = 64;
  let k = Buffer.from(key, "utf8");
  if (k.length > block) k = createHash("sha256").update(k).digest();
  k = Buffer.concat([k, Buffer.alloc(block - k.length)]);
  const ipad = Buffer.from(k.map((b) => b ^ 0x36)), opad = Buffer.from(k.map((b) => b ^ 0x5c));
  const inner = createHash("sha256").update(Buffer.concat([ipad, Buffer.from(message, "utf8")])).digest();
  return createHash("sha256").update(Buffer.concat([opad, inner])).digest("hex");
}

describe("spec section 10: HMAC signature", () => {
  it('signs {"a":1} with s3cret as sha256=<lowercase hex>', () => {
    const body = '{"a":1}', secret = "s3cret";
    const expected = hmacByHand(secret, body);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    expect(signature(body, secret)).toBe(`sha256=${expected}`);
    // A second opinion from OpenSSL where it is installed (macOS, Linux and the GitHub Windows runner have it).
    let openssl: string | null = null;
    try {
      openssl = execFileSync("openssl", ["dgst", "-sha256", "-hmac", secret], { input: body, encoding: "utf8", timeout: 3000 }).trim().split(/\s+/).pop()!.toLowerCase();
    } catch {
      openssl = null;
    }
    if (openssl) expect(signature(body, secret)).toBe(`sha256=${openssl}`);
  });
  it("the by-hand HMAC agrees with RFC 4231 test case 2", () => {
    expect(hmacByHand("Jefe", "what do ya want for nothing?")).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  });
});

const run = (patch: Partial<Run> = {}): Run => ({ id: "run-1", parentRunId: null, memberId: "m", origin: "schedule", input: "in", output: "out", status: "succeeded", error: "", steps: [], startedAt: "2026-12-24T00:00:00Z", endedAt: "2026-12-24T00:00:05Z", ...patch });

describe("outgoing webhooks", () => {
  const member = newMember("agent", { name: "Atlas" });
  it("posts the spec's JSON body, signed over the exact bytes", async () => {
    const stub = await serve(() => ({ json: { ok: true } }));
    const body = outgoingBody(run({ output: "x".repeat(25_000) }), member, new Date("2026-12-24T09:30:00.123Z"));
    const hook = { ...newWebhook("out"), name: "Tell Slack", url: `${stub.url}/hook` };
    expect(await sendOutgoing(hook, body, "s3cret", fetch)).toBeNull();
    const got = stub.seen[0];
    expect(got.method).toBe("POST");
    expect(got.headers["content-type"]).toBe("application/json");
    expect(got.headers["x-lahlah-signature"]).toBe(`sha256=${hmacByHand("s3cret", got.text)}`);
    expect(Object.keys(got.body)).toEqual(["event", "at", "agent", "runId", "origin", "input", "output"]);
    expect(got.body).toMatchObject({ event: "run.succeeded", at: "2026-12-24T09:30:00Z", agent: { id: member.id, name: "Atlas" }, runId: "run-1", origin: "schedule", input: "in" });
    expect(got.body.output).toHaveLength(20_000);
    await stub.close();
  });
  it("sends no signature without a secret, and reports a failure instead of throwing", async () => {
    const stub = await serve(() => ({ status: 500, json: {} }));
    const hook = { ...newWebhook("out"), url: `${stub.url}/hook` };
    expect(await sendOutgoing(hook, outgoingBody(run({ status: "failed", output: "", error: "boom" }), member, new Date()), null, fetch)).toMatch(/500/);
    expect(stub.seen[0].headers["x-lahlah-signature"]).toBeUndefined();
    expect(stub.seen[0].body).toMatchObject({ event: "run.failed", output: "boom" });
    expect(stub.seen).toHaveLength(1); // no retry
    await stub.close();
    expect(await sendOutgoing(hook, "{}", null, fetch)).toMatch(/could not be reached/);
    expect(await sendOutgoing({ ...hook, url: "http://example.com/plain-http" }, "{}", null, fetch)).toMatch(/https/);
  });
});

describe("incoming webhooks", () => {
  const hook = { ...newWebhook("in"), name: "From CRM", prompt: "Handle this lead" };
  const agent = newMember("agent", { name: "Atlas", webhooks: [hook, { ...newWebhook("out"), url: "https://x.example" }] });
  const team: Team = { ...emptyTeam(), members: [agent] };
  const secrets = (id: string) => (id === hook.id ? "top-secret" : null);
  const req = (patch = {}) => ({ method: "POST", path: `/hooks/${hook.id}`, authorization: "Bearer top-secret", body: "hello", ...patch });

  it("accepts the right id and secret and builds the run input", () => {
    expect(incoming(req(), team, secrets)).toEqual({ status: 202, member: agent, input: "Handle this lead\n\nhello" });
    const long = incoming(req({ body: "b".repeat(30_000) }), team, secrets);
    expect(long.status === 202 && long.input.length).toBe("Handle this lead\n\n".length + 20_000);
  });
  it("answers a bare 404 for anything else", () => {
    const out = agent.webhooks[1];
    const cases = [
      req({ authorization: "Bearer wrong" }), req({ authorization: undefined }), req({ authorization: "top-secret" }), req({ method: "GET" }),
      req({ path: "/hooks/unknown" }), req({ path: `/hooks/${hook.id}/extra` }), req({ path: "/" }), req({ path: `/hooks/${out.id}` }),
    ];
    for (const c of cases) expect(incoming(c, team, secrets)).toEqual({ status: 404 });
    expect(incoming(req(), team, () => null)).toEqual({ status: 404 }); // a webhook with no secret is refused
    expect(incoming(req({ authorization: "Bearer " }), team, () => "")).toEqual({ status: 404 });
    const off: Team = { ...team, members: [{ ...agent, webhooks: [{ ...hook, enabled: false }] }] };
    expect(incoming(req(), off, secrets)).toEqual({ status: 404 });
    expect(incoming(req(), { ...team, members: [{ ...agent, enabled: false }] }, secrets)).toEqual({ status: 404 });
  });

  describe("the listener", () => {
    let server: HookServer;
    const started: string[] = [];
    beforeAll(async () => {
      server = await startHookServer(0, (r) => {
        const result = incoming(r, team, secrets);
        if (result.status !== 202) return { status: 404 };
        started.push(result.input);
        return { status: 202, json: { runId: "run-42" } };
      });
    });
    afterAll(() => server.close());

    it("listens on 127.0.0.1 only", () => {
      expect(server.address).toBe("127.0.0.1");
    });
    it("answers 202 with the run id, and 404 with no detail", async () => {
      const url = `http://127.0.0.1:${server.port}/hooks/${hook.id}`;
      const good = await fetch(url, { method: "POST", headers: { Authorization: "Bearer top-secret" }, body: "lead: Acme" });
      expect(good.status).toBe(202);
      expect(await good.json()).toEqual({ runId: "run-42" });
      expect(started).toEqual(["Handle this lead\n\nlead: Acme"]);
      for (const bad of [
        await fetch(url, { method: "POST", headers: { Authorization: "Bearer nope" }, body: "x" }),
        await fetch(url, { method: "POST", body: "x" }),
        await fetch(url),
        await fetch(`http://127.0.0.1:${server.port}/`, { method: "OPTIONS" }),
      ]) {
        expect(bad.status).toBe(404);
        expect(await bad.text()).toBe("");
      }
      expect(started).toHaveLength(1);
    });
    it("refuses a request sent to another host name (DNS rebinding) and an oversized body", async () => {
      const status = await new Promise<number>((resolve, reject) => {
        const r = http.request({ host: "127.0.0.1", port: server.port, path: `/hooks/${hook.id}`, method: "POST", headers: { Authorization: "Bearer top-secret", Host: "evil.example.com" } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        r.on("error", reject);
        r.end("x");
      });
      expect(status).toBe(404);
      expect(started).toHaveLength(1);
      const big = await fetch(`http://127.0.0.1:${server.port}/hooks/${hook.id}`, { method: "POST", headers: { Authorization: "Bearer top-secret" }, body: "x".repeat(2_000_000) }).catch(() => null);
      expect(big === null || big.status === 413).toBe(true);
    });
  });
});
