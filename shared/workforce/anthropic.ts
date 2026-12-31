// Claude through the official SDK (spec section 2, "Anthropic wire format").
// The SDK builds the request (key header, API version 2026-10-21, JSON body) and retries transient
// failures; this file decides what goes in the body and how each stop reason is read.
import Anthropic from "@anthropic-ai/sdk";
import { UsageCount } from "./usage";
import { ProviderError, httpError, scrub, type Conversation, type ConversationSpec, type ProviderAccess, type ProviderInfo, type ToolAnswer, type ToolCall, type Turn } from "./providers";

const MAX_TOKENS = 16000;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** The models the spec lists for server-side fallback when a request is declined. */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-6", "claude-sonnet-5-5"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

function client(access: ProviderAccess): Anthropic {
  // The key and base URL are always given here, so the SDK never reads this PC's environment or profiles.
  // A redirect is an error, as for every other provider: the key is never followed to another address.
  const fetcher: typeof fetch = (input, init) => access.fetch(input, { ...init, redirect: "error" });
  return new Anthropic({ apiKey: access.apiKey, baseURL: access.baseUrl.replace(/\/+$/, ""), fetch: fetcher, logLevel: "off" });
}

function failure(p: ProviderInfo, e: unknown, apiKey: string): ProviderError {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return httpError(p, e.status, e.apiMessage ?? "the key was not accepted.", apiKey);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError(`${p.label}: no answer in time. Try again.`);
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError(`${p.label}: could not reach the API. Check the connection and the base URL.`);
  if (e instanceof Anthropic.APIError && typeof e.status === "number") return httpError(p, e.status, e.apiMessage ?? "", apiKey);
  if (e instanceof Anthropic.AnthropicError) return new ProviderError(scrub(`${p.label}: ${e.message}`, apiKey));
  return new ProviderError(`${p.label}: the request failed.`);
}

export class AnthropicConversation implements Conversation {
  private client: Anthropic;
  readonly messages: Anthropic.Beta.BetaMessageParam[];
  readonly usage = new UsageCount();

  constructor(private p: ProviderInfo, private access: ProviderAccess, private spec: ConversationSpec) {
    this.client = client(access);
    this.messages = [{ role: "user", content: spec.input }];
  }

  private async call(): Promise<Anthropic.Beta.BetaMessage | Anthropic.Message> {
    const { model, system, effort } = this.spec;
    const tools = this.spec.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Tool.InputSchema }));
    const output = EFFORTS.has(effort) ? { output_config: { effort: effort as Effort } } : {};
    if (FALLBACK_MODELS.has(model)) {
      return this.client.beta.messages.create({
        model, max_tokens: MAX_TOKENS, system, messages: this.messages, ...(tools.length ? { tools } : {}), ...output,
        betas: [FALLBACK_BETA], fallbacks: "default",
      });
    }
    // Other models (Claude Haiku 5.5, or an id the admin typed) take the same body without the fallback fields.
    return this.client.messages.create({
      model, max_tokens: MAX_TOKENS, system, messages: this.messages as Anthropic.MessageParam[], ...(tools.length ? { tools } : {}), ...output,
    });
  }

  async next(): Promise<Turn> {
    let res: Anthropic.Beta.BetaMessage | Anthropic.Message;
    try {
      res = await this.call();
    } catch (e) {
      throw failure(this.p, e, this.access.apiKey);
    }
    this.usage.addClaude(res.usage);
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n");
    switch (res.stop_reason) {
      case "tool_use": {
        // The whole content goes back unchanged: thinking and fallback blocks included.
        this.messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
        const calls: ToolCall[] = res.content.flatMap((b) =>
          b.type === "tool_use" ? [{ id: b.id, name: b.name, input: (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown> }] : [],
        );
        return { type: "tools", text, calls };
      }
      case "refusal":
        return { type: "refusal" };
      case "max_tokens":
        return { type: "answer", text: `${text}${text ? "\n\n" : ""}(cut off at the length limit)` };
      default:
        return { type: "answer", text };
    }
  }

  answer(results: ToolAnswer[]): void {
    this.messages.push({ role: "user", content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, is_error: r.isError, content: r.picture ? [
      { type: "text" as const, text: r.content },
      { type: "image" as const, source: { type: "base64" as const, media_type: r.picture.mime as "image/png" | "image/jpeg" | "image/gif" | "image/webp", data: r.picture.data } },
    ] : r.content })) });
  }
}

export async function listAnthropicModels(p: ProviderInfo, access: ProviderAccess): Promise<string[]> {
  try {
    const ids: string[] = [];
    for await (const m of client(access).models.list()) ids.push(m.id);
    return ids.sort((a, b) => a.localeCompare(b));
  } catch (e) {
    throw failure(p, e, access.apiKey);
  }
}
