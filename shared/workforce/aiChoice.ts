// Providers ▸ AI models (spec section 50): the ways to power the agents, as one row of choices, and what each one
// still needs. Pure rules: nothing is stored or started here.
import { providerInfo } from "./providers";
import { SUBSCRIPTIONS, notReady, runnerOf, statusText, subscriptionOf, type RunnerKind, type SubscriptionStates } from "./subscriptions";
import { defaultModel, modelChoices, newAgentModel, type DefaultModel, type ProviderId } from "./types";

export interface AiOption {
  /** A subscription's kind, or the provider id of an API key. */
  id: string;
  title: string;
  about: string;
  runner: RunnerKind;
  provider: ProviderId;
  /** One or two letters on the card. */
  mark: string;
}

const sub = (kind: "claude-code" | "codex", about: string, mark: string): AiOption => ({ id: kind, title: SUBSCRIPTIONS[kind].title, about, runner: kind, provider: SUBSCRIPTIONS[kind].provider, mark });
const key = (provider: ProviderId, mark: string, about = "Pay for what you use"): AiOption => ({ id: provider, title: `${providerInfo(provider)!.label} API key`, about, runner: "api", provider, mark });

/** In the order they are shown: each company's subscription beside its API key, then the other API keys. */
export const AI_OPTIONS: AiOption[] = [
  sub("claude-code", "Your Claude plan, through Claude Code", "C"), key("anthropic", "C"),
  sub("codex", "Your ChatGPT plan, through Codex", "O"), key("openai", "O"),
  key("deepseek", "D"), key("kimi", "K"), key("glm", "G"),
  key("minimax", "M", "Pay for what you use, or an M Plan Subscription Key"), key("openrouter", "R"),
];
export const aiOption = (id: string): AiOption => AI_OPTIONS.find((o) => o.id === id) ?? AI_OPTIONS[0];

export interface AiSetup { defaultRunner?: string; defaultModel?: DefaultModel | null; secrets: string[]; subscriptions: SubscriptionStates }

/** The choice new agents run on now. */
export function optionInUse(s: AiSetup): AiOption {
  const runner = runnerOf(s.defaultRunner);
  return aiOption(subscriptionOf(runner) ? runner : newAgentModel(s.defaultModel).provider);
}

/** Whether a choice can be used on this computer, and the words for it. */
export function optionState(o: AiOption, s: AiSetup): { ready: boolean; text: string } {
  if (o.runner !== "api") return { ready: !notReady(o.runner, s.subscriptions[o.runner]), text: statusText(o.runner, s.subscriptions[o.runner]) };
  const ready = s.secrets.includes(`provider:${o.provider}`);
  return { ready, text: ready ? "Key set" : "No key" };
}

/** The choice that is open when the page opens: the one in use when it works, else the first one that works, else the one in use. */
export function optionToOpen(s: AiSetup): AiOption {
  const inUse = optionInUse(s);
  return optionState(inUse, s).ready ? inUse : AI_OPTIONS.find((o) => optionState(o, s).ready) ?? inUse;
}

/**
 * What the device stores when this choice is connected while the one in use does not work: the choice with its first
 * model, so that the agents can start. Null when it is the one in use already (its model stays), when the one in use
 * works, or when this choice has no built-in models.
 */
export function connectDefault(o: AiOption, s: AiSetup): { defaultRunner: RunnerKind; defaultModel: DefaultModel } | null {
  const model = defaultModel(o.provider);
  const inUse = optionInUse(s);
  if (!model || o === inUse || optionState(inUse, s).ready) return null;
  return { defaultRunner: o.runner, defaultModel: { provider: o.provider, model } };
}

/** The models a choice offers: its built-in ones first, then the loaded ones that are not among them, filtered by what is typed. */
export function modelsFor(provider: string, loaded: string[], typed = ""): { choices: { id: string; label: string }[]; more: string[]; own: string } {
  const choices = modelChoices(provider);
  const q = typed.trim().toLowerCase();
  const more = [...new Set(loaded)].filter((id) => !choices.some((c) => c.id === id) && (!q || id.toLowerCase().includes(q)));
  const known = choices.some((c) => c.id.toLowerCase() === q) || loaded.some((id) => id.toLowerCase() === q);
  return { choices, more, own: q && !known ? typed.trim().slice(0, 200) : "" };
}
