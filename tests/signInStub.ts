// A local MCP server that needs a sign-in, together with its authorization server. It checks what a real
// one checks: the exact return address, PKCE, the resource, one use per code and per refresh token.
// Self-contained and plain enough for Node to run as it is: tests/e2e.mjs uses it too.
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface SignInOptions {
  /** False: the service offers no registration. */
  registration?: boolean;
  /** False: the 401 does not say where the metadata is. */
  challenge?: boolean;
  /** What the authorization server calls itself, when that is not true. */
  issuer?: string;
  resource?: string;
  authorizationEndpoint?: string;
  expiresIn?: number;
  /** Metadata only in the OpenID place after the path. */
  openid?: boolean;
  deny?: boolean;
  /** Names another server in the browser's answer. */
  wrongIss?: boolean;
}
export interface SignInSeen { method: string; path: string; authorization: string; form: Record<string, string>; body: any }

export async function signInServer(options: SignInOptions = {}) {
  const seen: SignInSeen[] = [];
  const clients = new Map<string, string>();
  const codes = new Map<string, URLSearchParams>();
  const access = new Set<string>(), refresh = new Set<string>();
  let url = "";
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const at = new URL(req.url ?? "/", url);
      const isForm = (req.headers["content-type"] ?? "").includes("form");
      const form = isForm ? Object.fromEntries(new URLSearchParams(text)) : {};
      const body = text && !isForm ? JSON.parse(text) : undefined;
      seen.push({ method: req.method ?? "", path: at.pathname, authorization: req.headers.authorization ?? "", form, body });
      const reply = (status: number, json?: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(json === undefined ? "" : JSON.stringify(json));
      };
      const resource = options.resource ?? `${url}/mcp`;
      const issuer = `${url}/tenant`;
      const issue = () => {
        const pair = { access_token: `at-${randomUUID()}`, refresh_token: `rt-${randomUUID()}` };
        access.add(pair.access_token);
        refresh.add(pair.refresh_token);
        reply(200, { ...pair, token_type: "Bearer", expires_in: options.expiresIn ?? 3600 });
      };
      const metadata = {
        issuer: options.issuer ?? issuer, authorization_endpoint: options.authorizationEndpoint ?? `${url}/authorize`, token_endpoint: `${url}/token`,
        ...(options.registration === false ? {} : { registration_endpoint: `${url}/register` }),
        code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
      };

      if (at.pathname === "/mcp") {
        if (!access.has((req.headers.authorization ?? "").replace("Bearer ", ""))) {
          return reply(401, { error: "unauthorized" }, { "WWW-Authenticate": options.challenge === false ? "Bearer" : `Bearer realm="stub", resource_metadata="${url}/about", scope="read offline_access"` });
        }
        if (body?.id === undefined) return reply(202);
        const result = body.method === "initialize" ? { protocolVersion: "2025-06-18" }
          : body.method === "tools/list" ? { tools: [{ name: "search", description: "Search pages", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {} } }] }
          : { content: [{ type: "text", text: "found it" }] };
        return reply(200, { jsonrpc: "2.0", id: body.id, result });
      }
      if (at.pathname === (options.challenge === false ? "/.well-known/oauth-protected-resource/mcp" : "/about")) return reply(200, { resource, authorization_servers: [issuer], scopes_supported: ["read"] });
      if (at.pathname === (options.openid ? "/tenant/.well-known/openid-configuration" : "/.well-known/oauth-authorization-server/tenant")) return reply(200, metadata);
      if (at.pathname === "/register" && options.registration !== false) {
        const [redirect] = body.redirect_uris;
        if (body.redirect_uris.length !== 1 || !/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(redirect) || body.token_endpoint_auth_method !== "none") return reply(400, { error: "invalid_client_metadata" });
        const id = `client-${clients.size + 1}`;
        clients.set(id, redirect);
        return reply(201, { ...body, client_id: id });
      }
      if (at.pathname === "/authorize") {
        const q = at.searchParams, redirect = q.get("redirect_uri") ?? "";
        const good = q.get("response_type") === "code" && clients.get(q.get("client_id") ?? "") === redirect && q.get("code_challenge_method") === "S256" && (q.get("code_challenge") ?? "").length === 43
          && (q.get("state") ?? "").length >= 32 && q.get("resource") === resource;
        if (!good) return reply(400, { error: "invalid_request" });
        const back = new URL(redirect);
        back.searchParams.set("state", q.get("state")!);
        back.searchParams.set("iss", options.wrongIss ? "https://other.example.com" : issuer);
        if (options.deny) back.searchParams.set("error", "access_denied");
        else {
          const code = randomUUID();
          codes.set(code, q);
          back.searchParams.set("code", code);
        }
        return reply(302, undefined, { Location: back.href });
      }
      if (at.pathname === "/token") {
        if (form.resource !== resource || !clients.has(form.client_id)) return reply(400, { error: "invalid_target" });
        if (form.grant_type === "refresh_token") return refresh.delete(form.refresh_token) ? issue() : reply(400, { error: "invalid_grant" });
        const asked = codes.get(form.code);
        codes.delete(form.code);
        const verified = createHash("sha256").update(form.code_verifier ?? "").digest("base64url") === asked?.get("code_challenge");
        return asked && verified && asked.get("client_id") === form.client_id && asked.get("redirect_uri") === form.redirect_uri ? issue() : reply(400, { error: "invalid_grant" });
      }
      reply(404, { error: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url, seen, options,
    count: (path: string) => seen.filter((r) => r.path === path).length,
    /** Every access token given out so far stops working. */
    expire: () => access.clear(),
    /** The refresh tokens too: only a new sign-in helps. */
    end: () => { access.clear(); refresh.clear(); },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
