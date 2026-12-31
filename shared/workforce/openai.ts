// OpenAI-compatible chat completions (spec section 2), used for OpenAI, DeepSeek, GLM, Kimi, MiniMax and OpenRouter.
import { ProviderError, httpError, scrub, type Conversation, type ConversationSpec, type ProviderAccess, type ProviderInfo, type ToolAnswer, type ToolCall, type Turn } from "./providers";
import { NO_PICTURES } from "./files";
import { UsageCount } from "./usage";
import { cut } from "./types";

const TIMEOUT = 600_000;
const join = (base: string, path: string) => `${base.replace(/\/+$/, "")}${path}`;

async function send(p: ProviderInfo, access: ProviderAccess, path: string, init: RequestInit): Promise<Response> {
  try {
    return await access.fetch(join(access.baseUrl, path), { ...init, headers: { Authorization: `Bearer ${access.apiKey}`, ...init.headers }, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
  } catch (e) {
    const name = (e as Error)?.name;
    throw new ProviderError(name === "TimeoutError" || name === "AbortError" ? `${p.label}: no answer within ${TIMEOUT / 60_000} minutes.` : `${p.label}: could not reach ${hostOf(access.baseUrl)}. Check the connection and the base URL.`);
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "the server";
  }
};

/** The API's own error message from a failed answer. */
function apiMessage(body: string): string {
  try {
    const j = JSON.parse(body);
    const m = j?.error?.message ?? j?.message ?? (typeof j?.error === "string" ? j.error : null);
    if (typeof m === "string" && m) return cut(m, 500);
  } catch {
    // Not JSON: show the start of the text.
  }
  return cut(body.replace(/\s+/g, " ").trim(), 300);
}

export class OpenAIConversation implements Conversation {
  /** Assistant messages are kept exactly as the API returned them (unknown fields included). */
  readonly messages: Record<string, unknown>[];
  readonly usage = new UsageCount();
  private dropReasoning = false;
  /** The messages that carry pictures, and whether the model refused them. A tool's message can hold only text. */
  private pictures = new Set<Record<string, unknown>>();
  private noPictures = false;

  constructor(private p: ProviderInfo, private access: ProviderAccess, private spec: ConversationSpec) {
    this.messages = [{ role: "system", content: spec.system }, { role: "user", content: spec.input }];
  }

  private post(): Promise<Response> {
    const messages = this.dropReasoning
      ? this.messages.map((m) => {
          if (m.role !== "assistant" || !("reasoning_content" in m)) return m;
          const { reasoning_content: _dropped, ...rest } = m;
          return rest;
        })
      : this.messages;
    const body: Record<string, unknown> = { model: this.spec.model, messages };
    if (this.spec.tools.length) body.tools = this.spec.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
    return send(this.p, this.access, "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  async next(): Promise<Turn> {
    let res = await this.post();
    let text = await res.text();
    if (res.status === 400 && !this.dropReasoning && text.includes("reasoning_content")) {
      // Some providers refuse their own reasoning field when it is sent back: try once without it.
      this.dropReasoning = true;
      res = await this.post();
      text = await res.text();
    }
    if (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status) && this.pictures.size && !this.noPictures) {
      // Not every model can look at a picture: ask once more without them.
      this.noPictures = true;
      for (const m of this.pictures) m.content = NO_PICTURES;
      res = await this.post();
      text = await res.text();
    }
    if (!res.ok) throw httpError(this.p, res.status, apiMessage(text), this.access.apiKey);
    let message: any;
    try {
      const body = JSON.parse(text);
      this.usage.addOpenAI(body?.usage);
      message = body?.choices?.[0]?.message;
    } catch {
      message = undefined;
    }
    if (!message || typeof message !== "object") throw new ProviderError(`${this.p.label}: the answer had no message in it.`);
    const content = typeof message.content === "string" ? message.content : "";
    if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
      this.messages.push(message);
      const calls: ToolCall[] = message.tool_calls.map((c: any, i: number) => {
        const call: ToolCall = { id: String(c?.id ?? `call_${i}`), name: String(c?.function?.name ?? ""), input: {} };
        const args = c?.function?.arguments;
        if (typeof args === "string" && args.trim()) {
          try {
            const parsed = JSON.parse(args);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) call.input = parsed;
            else call.inputError = "The tool arguments must be a JSON object.";
          } catch (e) {
            call.inputError = `The tool arguments were not valid JSON: ${(e as Error).message}`;
          }
        } else if (args && typeof args === "object") {
          call.input = args;
        }
        return call;
      });
      return { type: "tools", text: content, calls };
    }
    return { type: "answer", text: content };
  }

  answer(results: ToolAnswer[]): void {
    for (const r of results) this.messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
    const shown = results.filter((r) => r.picture);
    if (!shown.length) return;
    const message = { role: "user", content: this.noPictures ? NO_PICTURES : shown.flatMap((r) => [{ type: "text", text: r.content }, { type: "image_url", image_url: { url: `data:${r.picture!.mime};base64,${r.picture!.data}` } }]) };
    this.messages.push(message);
    if (!this.noPictures) this.pictures.add(message);
  }
}

export async function listOpenAIModels(p: ProviderInfo, access: ProviderAccess): Promise<string[]> {
  const res = await send(p, access, "/models", { method: "GET" });
  const text = await res.text();
  if (!res.ok) throw httpError(p, res.status, apiMessage(text), access.apiKey);
  try {
    const data = JSON.parse(text)?.data;
    if (Array.isArray(data)) return data.map((m) => m?.id).filter((id): id is string => typeof id === "string" && !!id).sort((a, b) => a.localeCompare(b));
  } catch {
    // Falls through to the error below.
  }
  throw new ProviderError(scrub(`${p.label}: the model list could not be read.`, access.apiKey));
}
