// Signing in to an MCP server (OAuth 2.1 as the MCP specification asks for it): finding the service's
// sign-in, registering this app there, and turning the browser's answer into tokens that can be renewed.
// The browser and the local page it returns to are in electron/signIn.ts.
import { McpError } from "./mcp";
import { allowedUrl } from "./team";
import { cut } from "./types";

const TIMEOUT = 20_000;
export const NEEDS_TOKEN = "This service does not offer a sign-in this app can use. It needs a token: create one on the service's website and paste it in the token field.";
const MISMATCH = "The sign-in details of this service do not match its address, so the sign-in was stopped.";
const UNREACHABLE = "The service's sign-in could not be reached. Try again later.";

/** What a sign-in leaves behind, kept as one encrypted secret. It is good for `url` only. */
export interface Grant { url: string; resource: string; tokenEndpoint: string; clientId: string; clientSecret?: string; accessToken: string; refreshToken: string | null; expiresAt: number | null }
export interface AuthServer { issuer: string; authorizationEndpoint: string; tokenEndpoint: string; registrationEndpoint: string; sendsIssuer: boolean; resource: string; scope: string }
/** The service turned the renewal down: only a new sign-in helps. */
export class SignInEnded extends McpError {}

export function readGrant(text: string | null): Grant | null {
  try {
    const g = JSON.parse(text ?? "");
    return g && [g.url, g.resource, g.tokenEndpoint, g.clientId, g.accessToken].every((v) => typeof v === "string" && v) ? g : null;
  } catch {
    return null;
  }
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const randomText = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
/** One value of a WWW-Authenticate header. */
const param = (header: string | null, name: string) => {
  const m = new RegExp(`(?:^|[\\s,])${name}=(?:"([^"]*)"|([^\\s,]+))`, "i").exec(header ?? "");
  return m?.[1] ?? m?.[2];
};
/** "https://a.com" and "https://a.com/" name the same issuer; any other difference counts. */
export const sameIssuer = (a: unknown, b: string) => typeof a === "string" && URL.canParse(a) && new URL(a).href === new URL(b).href;
/** A server may describe itself or a parent path on its own origin, nothing else. */
const covers = (resource: string, url: URL) => {
  if (!URL.canParse(resource)) return false;
  const r = new URL(resource);
  return r.origin === url.origin && `${url.pathname}/`.startsWith(`${r.pathname.replace(/\/$/, "")}/`);
};

/** Finds the service's sign-in from its address and the WWW-Authenticate header of its 401. With a client of the person's own, it need not offer registration. */
export async function discover(server: string, challenge: string | null, http: typeof fetch, ownClient = false): Promise<AuthServer> {
  const at = new URL(server);
  // Only a server on this computer may point to plain http, and then only to this computer.
  const usable = (u: unknown): u is string => typeof u === "string" && allowedUrl(u) && (at.protocol === "http:" || new URL(u).protocol === "https:");
  let unreachable = false;
  const get = async (url: string): Promise<any> => {
    try {
      const res = await http(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
      if (res.ok) return await res.json().catch(() => null);
      await res.body?.cancel().catch(() => {});
    } catch {
      unreachable = true;
    }
    return null;
  };

  const path = at.pathname.replace(/\/$/, "");
  const places = [param(challenge, "resource_metadata"), `${at.origin}/.well-known/oauth-protected-resource${path}`, `${at.origin}/.well-known/oauth-protected-resource`];
  let about: any = null;
  for (const place of new Set(places.filter(usable))) if ((about = await get(place))) break;
  const resource = typeof about?.resource === "string" ? about.resource : at.origin + at.pathname + at.search;
  if (!covers(resource, at)) throw new McpError(MISMATCH);

  // A server without that document is its own authorization server (the first MCP sign-in specification).
  const issuer = Array.isArray(about?.authorization_servers) && about.authorization_servers.length ? about.authorization_servers[0] : at.origin;
  if (!usable(issuer)) throw new McpError(MISMATCH);
  const { origin, pathname } = new URL(issuer);
  const tail = pathname.replace(/\/$/, "");
  let mismatch = false;
  for (const place of new Set([`${origin}/.well-known/oauth-authorization-server${tail}`, `${origin}/.well-known/openid-configuration${tail}`, `${origin}${tail}/.well-known/openid-configuration`])) {
    const meta = await get(place);
    if (!meta) continue;
    if (!sameIssuer(meta.issuer, issuer)) {
      mismatch = true;
      continue;
    }
    const methods = meta.code_challenge_methods_supported;
    if ((!ownClient && !meta.registration_endpoint) || (Array.isArray(methods) && !methods.includes("S256"))) throw new McpError(NEEDS_TOKEN);
    if (![meta.authorization_endpoint, meta.token_endpoint, ...(ownClient ? [] : [meta.registration_endpoint])].every(usable)) throw new McpError(MISMATCH);
    const scopes = Array.isArray(about?.scopes_supported) ? about.scopes_supported.filter((s: unknown) => typeof s === "string").join(" ") : "";
    return {
      issuer, resource, scope: param(challenge, "scope") ?? scopes, sendsIssuer: meta.authorization_response_iss_parameter_supported === true,
      authorizationEndpoint: meta.authorization_endpoint, tokenEndpoint: meta.token_endpoint, registrationEndpoint: ownClient ? "" : meta.registration_endpoint,
    };
  }
  throw new McpError(mismatch ? MISMATCH : unreachable ? UNREACHABLE : NEEDS_TOKEN);
}

async function post(url: string, type: string, body: string, http: typeof fetch): Promise<{ status: number; ok: boolean; json: any }> {
  try {
    const res = await http(url, { method: "POST", headers: { "Content-Type": type, Accept: "application/json" }, body, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
    return { status: res.status, ok: res.ok, json: await res.json().catch(() => null) };
  } catch {
    throw new McpError(UNREACHABLE);
  }
}

/** Registers this app as a public client for exactly one return address. Returns the client id. */
export async function register(server: AuthServer, redirect: string, http: typeof fetch): Promise<string> {
  const r = await post(server.registrationEndpoint, "application/json", JSON.stringify({
    client_name: "LahLah OPC", application_type: "native", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"], token_endpoint_auth_method: "none", ...(server.scope ? { scope: server.scope } : {}),
  }), http);
  if (!r.ok || typeof r.json?.client_id !== "string" || !r.json.client_id) throw new McpError(r.status >= 500 ? UNREACHABLE : NEEDS_TOKEN);
  return r.json.client_id;
}

export async function authorizeUrl(server: AuthServer, clientId: string, redirect: string, state: string, verifier: string, extra: Record<string, string> = {}): Promise<string> {
  const url = new URL(server.authorizationEndpoint);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const query: Record<string, string> = { response_type: "code", client_id: clientId, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: "S256", resource: server.resource };
  if (server.scope) query.scope = server.scope;
  // OpenID Connect gives a renewable sign-in only when the consent page is shown.
  if (server.scope.split(" ").includes("offline_access")) query.prompt = "consent";
  for (const [k, v] of Object.entries({ ...query, ...extra })) url.searchParams.set(k, v);
  return url.href;
}

/** Reads what the browser brought back (its `state` is checked already). Returns the code. */
export function readAnswer(server: AuthServer, answer: URLSearchParams): string {
  const iss = answer.get("iss");
  if (iss === null ? server.sendsIssuer : !sameIssuer(iss, server.issuer)) throw new McpError(MISMATCH);
  const error = answer.get("error"), code = answer.get("code");
  if (error === "access_denied") throw new McpError("Access was not allowed in the browser, so you are not signed in.");
  if (error || !code) throw new McpError(`The service stopped the sign-in: ${cut(answer.get("error_description") || error || "it sent no code", 200)}`);
  return code;
}

type Client = Pick<Grant, "url" | "resource" | "tokenEndpoint" | "clientId" | "clientSecret">;
async function tokens(client: Client, form: Record<string, string>, old: string | null, http: typeof fetch): Promise<Grant> {
  const r = await post(client.tokenEndpoint, "application/x-www-form-urlencoded", new URLSearchParams({ ...form, client_id: client.clientId, ...(client.clientSecret ? { client_secret: client.clientSecret } : {}), resource: client.resource }).toString(), http);
  if (r.status === 400 || r.status === 401) throw new SignInEnded("The service did not accept the sign-in. Sign in again.");
  const t = r.json;
  if (!r.ok || typeof t?.access_token !== "string" || !t.access_token || (t.token_type && String(t.token_type).toLowerCase() !== "bearer")) throw new McpError("The service did not finish the sign-in. Try again later.");
  const { url, resource, tokenEndpoint, clientId, clientSecret } = client;
  return {
    url, resource, tokenEndpoint, clientId, ...(clientSecret ? { clientSecret } : {}), accessToken: t.access_token,
    refreshToken: typeof t.refresh_token === "string" && t.refresh_token ? t.refresh_token : old,
    expiresAt: Number(t.expires_in) > 0 ? Date.now() + Number(t.expires_in) * 1000 : null,
  };
}

export const exchange = (client: Client, code: string, redirect: string, verifier: string, http: typeof fetch) =>
  tokens(client, { grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier }, null, http);
/** A service may replace the refresh token on each use; otherwise the old one stays good. */
export const renew = (grant: Grant, http: typeof fetch) => tokens(grant, { grant_type: "refresh_token", refresh_token: grant.refreshToken ?? "" }, grant.refreshToken, http);
