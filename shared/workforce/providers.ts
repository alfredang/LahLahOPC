// Model providers (spec section 2): the table, the shared conversation shape, and error wording.
import type { UsageCount } from "./usage";
import type { Picture } from "./files";
import type { ProviderId } from "./types";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  wire: "anthropic" | "openai";
  baseUrl: string;
  /** Other official endpoints offered as a one-click choice. */
  alternatives?: { label: string; url: string }[];
  /** Where the admin creates an API key. */
  keyUrl?: string;
}

export const PROVIDERS: ProviderInfo[] = [
  { id: "anthropic", label: "Claude", wire: "anthropic", baseUrl: "https://api.anthropic.com", keyUrl: "https://platform.claude.com/settings/keys" },
  { id: "openai", label: "OpenAI", wire: "openai", baseUrl: "https://api.openai.com/v1", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "deepseek", label: "DeepSeek", wire: "openai", baseUrl: "https://api.deepseek.com/v1", keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "glm", label: "GLM", wire: "openai", baseUrl: "https://api.z.ai/api/paas/v4", alternatives: [{ label: "China", url: "https://open.bigmodel.cn/api/paas/v4" }], keyUrl: "https://z.ai/manage-apikey/apikey-list" },
  { id: "kimi", label: "Kimi", wire: "openai", baseUrl: "https://api.moonshot.ai/v1", alternatives: [{ label: "China", url: "https://api.moonshot.cn/v1" }], keyUrl: "https://platform.moonshot.ai/console/api-keys" },
  { id: "minimax", label: "MiniMax", wire: "openai", baseUrl: "https://api.minimax.io/v1", alternatives: [{ label: "China", url: "https://api.minimaxi.com/v1" }], keyUrl: "https://platform.minimax.io/user-center/basic-information/interface-key" },
  { id: "openrouter", label: "OpenRouter", wire: "openai", baseUrl: "https://openrouter.ai/api/v1", keyUrl: "https://openrouter.ai/settings/keys" },
];

export const providerInfo = (id: string): ProviderInfo | undefined => PROVIDERS.find((p) => p.id === id);

export interface ToolDef { name: string; description: string; schema: Record<string, unknown> }
/** `inputError` is set when the model's arguments could not be read; the call is answered with that text. */
export interface ToolCall { id: string; name: string; input: Record<string, unknown>; inputError?: string }
export interface ToolAnswer { id: string; content: string; isError: boolean; /** For the model to look at (spec section 57). */ picture?: Picture }
export type Turn =
  | { type: "tools"; text: string; calls: ToolCall[] }
  | { type: "answer"; text: string }
  | { type: "refusal" };

/** One agent's exchange with its model: each `next()` is exactly one model call. */
export interface Conversation {
  /** What the provider reported over the calls so far (spec section 61). */
  readonly usage: UsageCount;
  next(): Promise<Turn>;
  answer(results: ToolAnswer[]): void;
}

export interface ProviderAccess { apiKey: string; baseUrl: string; fetch: typeof fetch }
export interface ConversationSpec { model: string; effort: string; system: string; tools: ToolDef[]; input: string }

/** An error whose message is safe to show and store: it never contains the API key. */
export class ProviderError extends Error {}

export const KEY_HINT = "Check the API key in Providers ▸ AI models.";
export const missingKey = (p: ProviderInfo) => `Add a ${p.label} API key in Providers ▸ AI models.`;

/** "<Provider> <status>: <the API's message>", with the key hint on 401/403 and the key scrubbed out. */
export function httpError(p: ProviderInfo, status: number, apiMessage: string, apiKey: string): ProviderError {
  let text = `${p.label} ${status}: ${apiMessage.trim() || "the request failed."}`;
  if (status === 401 || status === 403) text += ` ${KEY_HINT}`;
  return new ProviderError(scrub(text, apiKey));
}

export const scrub = (text: string, apiKey: string) => (apiKey ? text.split(apiKey).join("[key removed]") : text);
