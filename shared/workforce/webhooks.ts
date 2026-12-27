// Outgoing and incoming webhooks (spec section 1, "Webhook").
import { createHmac, timingSafeEqual } from "node:crypto";
import { allowedUrl, enabledAgent } from "./team";
import { cut, iso, type Member, type Run, type Team, type Webhook } from "./types";

export const BODY_MAX = 20_000;
const SEND_TIMEOUT = 15_000;

/** `sha256=` + the lowercase hex HMAC-SHA256 of the exact body bytes, keyed with the secret. */
export const signature = (body: string | Uint8Array, secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

export function outgoingBody(run: Run, member: Member, at: Date): string {
  const failed = run.status === "failed";
  return JSON.stringify({
    event: failed ? "run.failed" : "run.succeeded",
    at: iso(at),
    agent: { id: member.id, name: member.name },
    runId: run.id,
    origin: run.origin,
    input: run.input,
    // A failed run has no answer, so its error is what the receiver gets.
    output: cut(failed ? run.output || run.error : run.output, BODY_MAX),
  });
}

/** Sends one outgoing webhook. Returns null on success, or what went wrong (never throws, never retries). */
export async function sendOutgoing(hook: Webhook, body: string, secret: string | null, fetcher: typeof fetch): Promise<string | null> {
  if (!allowedUrl(hook.url)) return "the URL must be https:// (or http://localhost for testing).";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret) headers["X-LahLah-Signature"] = signature(body, secret);
  try {
    const res = await fetcher(hook.url, { method: "POST", headers, body, signal: AbortSignal.timeout(SEND_TIMEOUT), redirect: "error" });
    await res.body?.cancel().catch(() => {});
    return res.ok ? null : `the receiver answered ${res.status}.`;
  } catch (e) {
    const name = (e as Error)?.name;
    return name === "TimeoutError" || name === "AbortError" ? "no answer within 15 seconds." : "the receiver could not be reached.";
  }
}

export interface IncomingRequest { method: string; path: string; authorization: string | undefined; body: string }
export type IncomingResult = { status: 404 } | { status: 202; member: Member; input: string };

export const sameSecret = (given: string, expected: string) => {
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Decides what an incoming request does. Anything wrong (path, method, unknown or disabled hook, a hook
 * with no secret, a wrong secret) is the same bare 404, so a caller learns nothing by probing.
 */
export function incoming(req: IncomingRequest, team: Team, secretFor: (webhookId: string) => string | null): IncomingResult {
  const m = /^\/hooks\/([^/?#]+)$/.exec(req.path);
  if (req.method !== "POST" || !m) return { status: 404 };
  for (const member of team.members) {
    const hook = member.webhooks.find((w) => w.id === m[1]);
    if (!hook) continue;
    const secret = secretFor(hook.id);
    const given = /^Bearer (.+)$/.exec(req.authorization ?? "")?.[1];
    if (hook.direction !== "in" || !hook.enabled || !enabledAgent(member) || !secret || !given || !sameSecret(given, secret)) return { status: 404 };
    return { status: 202, member, input: [hook.prompt.trim(), cut(req.body, BODY_MAX)].filter(Boolean).join("\n\n") };
  }
  return { status: 404 };
}
