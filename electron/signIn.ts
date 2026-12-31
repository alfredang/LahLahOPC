// One sign-in to a connector's service: opens the browser, and waits on 127.0.0.1 for it to come back.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { McpClient, McpError, McpSignInError } from "../shared/workforce/mcp";
import { authorizeUrl, discover, exchange, randomText, readAnswer, register, type Grant } from "../shared/workforce/mcpAuth";

const HOST = "127.0.0.1";
export const SIGN_IN_TIMEOUT = 5 * 60_000;

export interface SignInRequest { url: string; fetch: typeof fetch; appVersion: string; open(url: string): Promise<void>; signal: AbortSignal; timeout?: number; own?: { id: string; secret: string; scope: string; /** The address Google opens the sign-in on. */ hint?: string } }

const page = (text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>LahLah OPC</title><body style="font:16px system-ui,sans-serif;max-width:32em;margin:20vh auto;padding:0 20px"><p>${text}</p><p>You can close this tab and go back to LahLah OPC.</p></body></html>`;

/** Listens for the one answer that carries `state`. Anything else is refused and the wait goes on. */
async function listen(state: string, signal: AbortSignal, timeout: number): Promise<{ redirect: string; answer: Promise<URLSearchParams>; close(): void }> {
  let done!: (q: URLSearchParams) => void, failed!: (e: Error) => void;
  const answer = new Promise<URLSearchParams>((resolve, reject) => ([done, failed] = [resolve, reject]));
  answer.catch(() => {});
  let origin = "";
  const server = http.createServer((req, res) => {
    const reply = (status: number, text: string, then?: () => void) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", Connection: "close" });
      res.end(page(text), then);
    };
    const at = URL.canParse(req.url ?? "", origin) ? new URL(req.url!, origin) : null;
    // The host is checked too, so a web page cannot reach this port under a name of its own.
    if (!at || req.method !== "GET" || `http://${req.headers.host}` !== origin || at.pathname !== "/callback") return reply(404, "There is nothing here.");
    if (at.searchParams.get("state") !== state) return reply(400, "This is not the sign-in LahLah OPC is waiting for.");
    reply(200, at.searchParams.has("code") ? "Thank you. LahLah OPC is finishing the sign-in." : "You were not signed in.", () => done(at.searchParams));
  });
  server.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, HOST, resolve));
  origin = `http://${HOST}:${(server.address() as AddressInfo).port}`;
  const cancel = () => failed(new McpError("The sign-in was cancelled."));
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  const timer = setTimeout(() => failed(new McpError("Nobody signed in within 5 minutes. Try again.")), timeout);
  return {
    redirect: `${origin}/callback`, answer,
    close: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      server.close();
      // A moment for the page to reach the browser.
      setTimeout(() => server.closeAllConnections(), 1000).unref();
    },
  };
}

export async function signIn({ url, fetch, appVersion, open, signal, timeout = SIGN_IN_TIMEOUT, own }: SignInRequest): Promise<Grant> {
  const web = ((input: string, init: RequestInit) => fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal })) as typeof globalThis.fetch;
  let challenge: string | null = null;
  // `own` is the person's own Google client. Google answers without a sign-in until a tool is used, so there is no 401 to start from.
  if (!own) {
    const refused = await new McpClient(url, null, web, appVersion).listTools().then(() => null, (e) => e);
    if (!refused) throw new McpError("This service works without a sign-in.");
    if (!(refused instanceof McpSignInError)) throw refused;
    challenge = refused.challenge;
  }
  const found = await discover(url, challenge, web, !!own);
  const server = own ? { ...found, scope: own.scope } : found;
  const state = randomText(), verifier = randomText();
  const wait = await listen(state, signal, timeout);
  try {
    const clientId = own?.id ?? (await register(server, wait.redirect, web));
    const link = await authorizeUrl(server, clientId, wait.redirect, state, verifier, own ? { access_type: "offline", prompt: "consent", ...(own.hint ? { login_hint: own.hint } : {}) } : {});
    signal.throwIfAborted();
    await open(link).catch(() => { throw new McpError("Your browser could not be opened."); });
    const code = readAnswer(server, await wait.answer);
    return await exchange({ url, resource: server.resource, tokenEndpoint: server.tokenEndpoint, clientId, ...(own ? { clientSecret: own.secret } : {}) }, code, wait.redirect, verifier, web);
  } finally {
    wait.close();
  }
}
