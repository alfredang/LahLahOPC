// Spec section 38: the AI assistant, a panel beside the pages.
import { describe, expect, it } from "vitest";
import { ASSISTANT_MIN, ASSISTANT_OVER, ASSISTANT_WIDTH, EMPTY_TITLE, NO_AGENT, STARTERS, assistantInput, assistantWidth, chatModels, pickModel, emptyHint, isAssistantKey, keepTurns, readTurns, readWidth, sendCheck, type ChatTurn } from "../shared/workforce/assistant";
import { EARLIER } from "../shared/workforce/channels";
import { updateEntries } from "../shared/workforce/update";
import { modelChoices, type Member, type Run } from "../shared/workforce/types";

const turns = (n: number): ChatTurn[] => Array.from({ length: n }, (_, i) => ({ owner: i % 2 === 0, text: `t${i}` }));

describe("spec section 38: the AI assistant", () => {
  it("test vector: the input is the message, the mark, then Owner and You with an empty line between", () => {
    const input = assistantInput("And the price?", [{ owner: true, text: "Plan a new drink" }, { owner: false, text: "A pandan latte." }]);
    expect(input).toBe(`And the price?${EARLIER}Owner: Plan a new drink\n\nYou: A pandan latte.`);
    expect(input.split("\n")).toEqual(["And the price?", "", "---", "Earlier in this chat, for context:", "", "Owner: Plan a new drink", "", "You: A pandan latte."]);
    // The first message of a chat is the message alone, and an error is not something that was said.
    expect(assistantInput("  Plan a new drink ", [])).toBe("Plan a new drink");
    expect(assistantInput("Again", [{ owner: true, text: "Hello" }, { owner: false, text: "No key", failed: true }])).toBe(`Again${EARLIER}Owner: Hello`);
  });

  it("test vector: 60 turns are kept as the newest 50, and the input carries at most 24 of them", () => {
    const kept = keepTurns(turns(60));
    expect([kept.length, kept[0].text, kept.at(-1)!.text]).toEqual([50, "t10", "t59"]);
    expect(keepTurns(turns(3))).toHaveLength(3);
    const said = assistantInput("Next", kept).split(EARLIER)[1].split("\n\n");
    expect([said.length, said[0], said.at(-1)]).toEqual([24, "Owner: t36", "You: t59"]);
    // What is on the device is read back with care.
    expect(readTurns(JSON.stringify(turns(60)))).toEqual(kept);
    expect(readTurns(JSON.stringify([{ owner: true, text: "Hi", more: 1 }, { owner: "yes", text: "x" }, null, { owner: false, text: "No key", failed: true }]))).toEqual([{ owner: true, text: "Hi" }, { owner: false, text: "No key", failed: true }]);
    for (const bad of [null, "", "{", "{}", "7"]) expect(readTurns(bad)).toEqual([]);
  });

  it("test vector: a click on a starter puts its text in the box and sends nothing", () => {
    // The panel puts a starter in the box; only Enter or Send sends, and the box's text is what is sent then.
    expect(STARTERS.map((g) => [g.group, g.items.length])).toEqual([["RUN THE COMPANY", 4], ["MANAGE THE TEAM", 3], ["PLAN MY DAY", 2]]);
    expect(STARTERS.flatMap((g) => g.items)).toEqual([
      "Propose this quarter's strategy", "Research my market and competitors", "Plan a new product", "Draft replies to customer questions",
      "Which AI agent should I add for marketing, and what should its role be?", "Suggest the roles a one person company needs, and who reports to whom", "Summarise what got done this week from my tasks",
      "What needs me today?", "What is overdue, and what should I chase first?",
    ]);
    expect(sendCheck({ text: "", agent: true, busy: false, consent: true })).toBe("nothing");
    expect(sendCheck({ text: STARTERS[0].items[0], agent: true, busy: false, consent: true })).toBe("send");
  });

  it("test vector: with the notice not accepted, sending starts no run", () => {
    expect(sendCheck({ text: "Plan a new drink", agent: true, busy: false, consent: false })).toBe("notice");
    // While a run goes the box takes no second message, and with no active agent there is nothing to send to.
    expect(sendCheck({ text: "Plan a new drink", agent: true, busy: true, consent: true })).toBe("nothing");
    expect(sendCheck({ text: "Plan a new drink", agent: false, busy: false, consent: true })).toBe("nothing");
    expect(sendCheck({ text: "  \n", agent: true, busy: false, consent: false })).toBe("nothing");
  });

  it("is as wide as the CEO drags it, within what the window has room for", () => {
    expect([assistantWidth(380, 1440), assistantWidth(600, 1440), assistantWidth(900, 1440), assistantWidth(100, 1440)]).toEqual([380, 600, 675, ASSISTANT_MIN]);
    // The pages keep 400 beside the panel, and 44 stay in sight when it lies over them.
    expect([assistantWidth(900, 1000), assistantWidth(900, 999), assistantWidth(900, 760)]).toEqual([388, 900, 716]);
    expect([readWidth("520"), readWidth(null), readWidth("wide"), readWidth("12")]).toEqual([520, 380, 380, 380]);
  });

  it("has the words and sizes of the spec, and the shortcut of each system", () => {
    expect([ASSISTANT_WIDTH, ASSISTANT_OVER]).toEqual([380, 1000]);
    expect(NO_AGENT).toBe("Add an AI agent first (Workforce ▸ Agent).");
    expect(EMPTY_TITLE).toBe("What should the team work on?");
    expect(emptyHint("Atlas")).toBe("Ask for advice on the business, or about your plan. Atlas answers with its tools and can ask its team.");
    const key = (more: object) => ({ key: "j", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more });
    expect([isAssistantKey(key({ ctrlKey: true }), false), isAssistantKey(key({ metaKey: true }), true), isAssistantKey(key({ key: "J", metaKey: true }), true)]).toEqual([true, true, true]);
    expect([isAssistantKey(key({ metaKey: true }), false), isAssistantKey(key({ ctrlKey: true }), true), isAssistantKey(key({}), false), isAssistantKey(key({ ctrlKey: true, shiftKey: true }), false), isAssistantKey(key({ key: "k", ctrlKey: true }), false)]).toEqual([false, false, false, false, false]);
  });

  it("a chat run is not an entry of CEO Update", () => {
    const run: Run = { id: "r1", parentRunId: null, memberId: "a", origin: "chat", input: "Plan a new drink", output: "A pandan latte.", status: "succeeded", error: "", steps: [], startedAt: "2026-12-29T01:00:00Z", endedAt: "2026-12-29T01:01:00Z" };
    expect(updateEntries([run])).toEqual([]);
    expect(updateEntries([{ ...run, origin: "task" }])).toHaveLength(1);
  });
});

describe("spec section 44: the model menu of the chat box", () => {
  const agent = (model: string, runner?: string, provider = "anthropic") => ({ runner, model: { provider, model, effort: "high" } }) as Member;

  it("test vector: the provider's models, the agent's own model last, and the subscription's default first", () => {
    expect(chatModels(agent("claude-haiku-5-5")).map((c) => c.id)).toEqual(modelChoices("anthropic").map((c) => c.id));
    expect(chatModels(agent("my-model")).at(-1)).toEqual({ id: "my-model", label: "my-model" });
    expect(chatModels(agent(""))[0].label).toBe("Choose a model");
    expect(chatModels(agent("", "claude-code"))[0].label).toBe("Claude Code's default");
    expect(chatModels(agent("", "codex", "openai"))[0].label).toBe("Codex's default");
  });

  it("test vector: a pick changes the model and drops the effort; the same model changes nothing", () => {
    expect(pickModel(agent("claude-haiku-5-5"), "claude-opus-5-6")?.model).toEqual({ provider: "anthropic", model: "claude-opus-5-6", effort: "" });
    expect(pickModel(agent("claude-haiku-5-5"), "claude-haiku-5-5")).toBeNull();
  });
});
