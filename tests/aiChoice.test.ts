// Spec section 50: Providers ▸ AI models, the ways to power the agents and what each one still needs.
import { describe, expect, it } from "vitest";
import { AI_OPTIONS, aiOption, connectDefault, modelsFor, optionInUse, optionState, optionToOpen, type AiSetup } from "../shared/workforce/aiChoice";

const none: AiSetup = { secrets: [], subscriptions: { "claude-code": { state: "missing" }, codex: { state: "missing" } } };
const withKey = (...ids: string[]): AiSetup => ({ ...none, secrets: ids.map((id) => `provider:${id}`) });
const claudePlan: AiSetup = { ...none, subscriptions: { "claude-code": { state: "ready", plan: "Max" }, codex: { state: "signedOut" } } };

describe("spec section 50: choosing the AI", () => {
  it("test vector: eight choices, each company's subscription beside its API key", () => {
    expect(AI_OPTIONS.map((o) => o.title)).toEqual(["Claude subscription", "Claude API key", "OpenAI subscription", "OpenAI API key", "DeepSeek API key", "Kimi API key", "GLM API key", "MiniMax API key", "OpenRouter API key"]);
    expect(AI_OPTIONS.map((o) => o.id)).toEqual(["claude-code", "anthropic", "codex", "openai", "deepseek", "kimi", "glm", "minimax", "openrouter"]);
    expect(aiOption("gone").id).toBe("claude-code");
  });

  it("test vector: the choice in use, and what each one says about itself", () => {
    expect(optionInUse(none).id).toBe("anthropic");
    expect(optionInUse({ ...none, defaultRunner: "codex" }).id).toBe("codex");
    expect(optionInUse({ ...none, defaultRunner: "hermes", defaultModel: { provider: "glm", model: "glm-5" } }).id).toBe("glm");
    expect(AI_OPTIONS.map((o) => optionState(o, claudePlan).text)).toEqual(["Signed in, Max plan", "No key", "Not signed in", "No key", "No key", "No key", "No key", "No key", "No key"]);
    expect(optionState(aiOption("kimi"), withKey("kimi"))).toEqual({ ready: true, text: "Key set" });
  });

  it("test vector: the page opens on what works: the one in use, else the first that is ready, else the one in use", () => {
    expect(optionToOpen(none).id).toBe("anthropic");
    expect(optionToOpen(claudePlan).id).toBe("claude-code");
    expect(optionToOpen(withKey("deepseek", "openai")).id).toBe("openai");
    expect(optionToOpen({ ...withKey("anthropic", "deepseek"), defaultModel: { provider: "deepseek", model: "deepseek-v4-pro" } }).id).toBe("deepseek");
  });

  it("test vector: connecting puts a choice in use only when nothing works yet, and never changes the model of the one in use", () => {
    expect(connectDefault(aiOption("claude-code"), none)).toEqual({ defaultRunner: "claude-code", defaultModel: { provider: "anthropic", model: "claude-haiku-5-5" } });
    expect(connectDefault(aiOption("openai"), none)).toEqual({ defaultRunner: "api", defaultModel: { provider: "openai", model: "gpt-6.2-sol" } });
    expect(connectDefault(aiOption("openai"), withKey("anthropic"))).toBeNull();
    expect(connectDefault(aiOption("anthropic"), { ...none, defaultModel: { provider: "anthropic", model: "claude-opus-5-6" } })).toBeNull();
    // OpenRouter has no built-in models: the person picks one.
    expect(connectDefault(aiOption("openrouter"), none)).toBeNull();
  });

  it("test vector: the models of a choice, searched, or typed", () => {
    const loaded = ["gpt-6.2-sol", "gpt-6-nano", "o5-mini", "gpt-6-nano"];
    expect(modelsFor("openai", loaded).choices.map((c) => c.id)).toContain("gpt-6.2-sol");
    expect(modelsFor("openai", loaded).more).toEqual(["gpt-6-nano", "o5-mini"]);
    expect(modelsFor("openai", loaded, "NANO")).toMatchObject({ more: ["gpt-6-nano"], own: "NANO" });
    expect(modelsFor("openai", loaded, " gpt-6-nano ").own).toBe("");
    expect(modelsFor("openrouter", [], "qwen/qwen4").own).toBe("qwen/qwen4");
    expect(modelsFor("openrouter", [])).toEqual({ choices: [], more: [], own: "" });
  });
});
