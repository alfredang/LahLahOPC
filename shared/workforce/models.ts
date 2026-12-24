// Picks the wire format for a provider. Kept apart from providers.ts so the window can use the provider
// table without bundling the model clients.
import { AnthropicConversation, listAnthropicModels } from "./anthropic";
import { OpenAIConversation, listOpenAIModels } from "./openai";
import type { Conversation, ConversationSpec, ProviderAccess, ProviderInfo } from "./providers";

export function openConversation(p: ProviderInfo, access: ProviderAccess, spec: ConversationSpec): Conversation {
  return p.wire === "anthropic" ? new AnthropicConversation(p, access, spec) : new OpenAIConversation(p, access, spec);
}

/** The provider's model ids, sorted. Doubles as the "test this key" check in Settings. */
export function listModels(p: ProviderInfo, access: ProviderAccess): Promise<string[]> {
  return p.wire === "anthropic" ? listAnthropicModels(p, access) : listOpenAIModels(p, access);
}
