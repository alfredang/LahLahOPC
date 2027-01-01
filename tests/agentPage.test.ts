// Spec sections 61 and 62: an agent's page in five groups, style and voice, tokens, and the theme.
import { afterEach, describe, expect, it } from "vitest";
import { Engine } from "../shared/workforce/engine";
import { defaultSettings, readData } from "../shared/planner";
import { systemPrompt } from "../shared/workforce/prompt";
import { AGENT_GROUPS, STYLES, stylePrompt, styleOf, voiceTitle } from "../shared/workforce/style";
import { countUsage } from "../shared/workforce/subscriptions";
import { newMember, readTeam } from "../shared/workforce/team";
import type { Run } from "../shared/workforce/types";
import { OTHERS, UsageCount, byAgent, byDay, shortTokens, usageTotal } from "../shared/workforce/usage";
import { claude, fakeHost, say, serve, trio, type Stub } from "./stub";

let stubs: Stub[] = [];
afterEach(async () => {
  await Promise.all(stubs.map((s) => s.close()));
  stubs = [];
});

const CONCISE = "Be brief. Give the answer first, and leave out what was not asked. This changes your wording only: the facts, the figures and what a task asks you to write stay exact.";
const run = (memberId: string, startedAt: string, tokensIn?: number, tokensOut?: number): Run => ({
  id: `${memberId}-${startedAt}`, parentRunId: null, memberId, origin: "task", input: "", output: "", status: "succeeded", error: "", steps: [], startedAt, endedAt: startedAt,
  ...(tokensIn === undefined ? {} : { tokensIn }), ...(tokensOut === undefined ? {} : { tokensOut }),
});
/** Local noon of a day, so the test holds in any time zone. */
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString();

describe("spec section 61: the groups, style and voice", () => {
  it("has the six groups in order (spec section 66)", () => {
    expect(AGENT_GROUPS.map(([, title]) => title)).toEqual(["Profile", "AI Model", "Memory", "Tools & Skills", "Channels", "Routines"]);
  });

  it("has the fourteen styles", () => {
    expect(STYLES.map(([id]) => id)).toEqual(["default", "helpful", "concise", "technical", "creative", "teacher", "kawaii", "catgirl", "shakespeare", "surfer", "noir", "uwu", "philosopher", "hype"]);
    expect(STYLES.map(([, title]) => title).join(" ")).toBe("Default Helpful Concise Technical Creative Teacher Kawaii Catgirl Shakespeare Surfer Noir Uwu Philosopher Hype");
    expect(stylePrompt("uwu")).toBe("## How you talk\nTawk in uwu speak, soft and siwwy. This changes your wording only: the facts, the figures and what a task asks you to write stay exact.");
  });

  it("writes a member without a default style, and keeps an unknown one and the voice", () => {
    const { team, atlas, nova, quill } = trio();
    Object.assign(atlas, { style: "default" });
    Object.assign(nova, { style: "pirate", voice: "gpt-live" });
    Object.assign(quill, { style: "concise", voice: "" });
    const back = readTeam(JSON.parse(JSON.stringify(team)));
    const of = (id: string) => back.members.find((m) => m.id === id)!;
    expect(["style" in of(atlas.id), "voice" in of(atlas.id)]).toEqual([false, false]);
    expect([of(nova.id).style, of(nova.id).voice]).toEqual(["pirate", "gpt-live"]);
    expect([of(quill.id).style, "voice" in of(quill.id)]).toEqual(["concise", false]);
    expect([styleOf("pirate"), styleOf(undefined), styleOf("noir")]).toEqual(["default", "default", "noir"]);
    expect([voiceTitle("gpt-live"), voiceTitle(undefined), voiceTitle("other")]).toEqual(["GPT-Live", "No voice", "other"]);
  });

  it("puts the style straight after the soul", () => {
    const { team, atlas } = trio();
    const now = new Date(2026, 11, 31);
    atlas.soul = "# Atlas\nCalm.";
    atlas.systemPrompt = "Plan the week.";
    expect(systemPrompt(team, atlas, now)).not.toContain("## How you talk");
    expect(systemPrompt(team, { ...atlas, style: "default" }, now)).not.toContain("## How you talk");
    expect(systemPrompt(team, { ...atlas, style: "pirate" }, now)).not.toContain("## How you talk");
    expect(systemPrompt(team, { ...atlas, style: "concise" }, now)).toContain(`## Your soul\n# Atlas\nCalm.\n\n## How you talk\n${CONCISE}\n\nPlan the week.`);
    // A voice changes nothing in a task.
    expect(systemPrompt(team, { ...atlas, voice: "gpt-live" }, now)).toBe(systemPrompt(team, atlas, now));
  });
});

describe("spec section 61: usage", () => {
  it("shows tokens short", () => {
    expect([0, 999, 1234, 15_499, 1_234_567, 12_300_000].map(shortTokens)).toEqual(["0", "999", "1.2k", "15k", "1.2M", "12M"]);
    expect([1000, 9999, 999_999].map(shortTokens)).toEqual(["1.0k", "9.9k", "999k"]);
  });

  it("sums by day and by agent", () => {
    const now = new Date(2026, 11, 31, 18);
    const runs = [run("a", at(2026, 12, 30), 100, 50), run("a", at(2026, 12, 31), 10, 5), run("b", at(2026, 12, 31), 1000, 0), run("a", at(2026, 12, 31)), run("b", at(2026, 12, 17), 500, 500)];
    const all = byDay(runs, null, now), own = byDay(runs, "a", now);
    expect(all).toHaveLength(14);
    expect(all.slice(-2).map((d) => d.tokens)).toEqual([150, 1015]);
    expect(own.slice(-2).map((d) => d.tokens)).toEqual([150, 15]);
    expect([all[0].day, all[13].day]).toEqual(["2026-12-18", "2026-12-31"]);
    // A run 14 days old is not in the charts.
    expect(all.reduce((sum, d) => sum + d.tokens, 0)).toBe(1165);
    expect(byAgent(runs, (id) => id.toUpperCase(), now)).toEqual([{ id: "b", name: "B", tokens: 1000 }, { id: "a", name: "A", tokens: 165 }]);
    expect(usageTotal(all)).toBe("1.1k tokens in 14 days");
    expect(usageTotal(byDay([run("a", at(2026, 12, 31))], null, now))).toBe("No tokens counted yet.");
  });

  it("keeps five agents and the others", () => {
    const now = new Date(2026, 11, 31, 18);
    const runs = [7, 6, 5, 4, 3, 2, 1].map((n) => run(`m${n}`, at(2026, 12, 31), n, 0));
    const slices = byAgent(runs, (id) => id, now);
    expect(slices.map((s) => s.tokens)).toEqual([7, 6, 5, 4, 3, 3]);
    expect(slices[5]).toEqual({ id: "", name: OTHERS, tokens: 3 });
  });

  it("counts what the providers report", () => {
    const count = new UsageCount(), kept: Partial<Run> = {};
    count.keep(kept as Run);
    expect(kept).toEqual({});
    count.addClaude({ input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 5 });
    expect([count.tokensIn, count.tokensOut]).toEqual([60, 5]);
    const other = new UsageCount();
    other.addOpenAI({ prompt_tokens: 12, completion_tokens: 3 });
    other.addOpenAI(undefined);
    other.keep(kept as Run);
    expect(kept).toEqual({ tokensIn: 12, tokensOut: 3 });
  });

  it("reads the tokens of Claude Code and Codex", () => {
    const one = new UsageCount(), two = new UsageCount();
    countUsage("claude-code", ['{"type":"assistant","message":{"usage":{"input_tokens":999}}}', '{"type":"result","subtype":"success","result":"Done","usage":{"input_tokens":10,"cache_read_input_tokens":30,"output_tokens":5}}'], one);
    countUsage("codex", ['{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":7}}', "not json turn.completed", '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'], two);
    expect([one.tokensIn, one.tokensOut, two.tokensIn, two.tokensOut]).toEqual([40, 5, 101, 8]);
    const none = new UsageCount();
    countUsage("codex", ['{"type":"turn.completed"}'], none);
    expect(none.reported).toBe(false);
  });

  it("a run keeps the tokens of its own calls, in both wire formats", async () => {
    const openai = await serve(() => ({ json: { ...say("Done."), usage: { prompt_tokens: 12, completion_tokens: 3 } } }));
    stubs.push(openai);
    const a = trio();
    const first = await new Engine(fakeHost(a.team, openai.url)).start(a.nova.id, "Say done.", "task").done;
    expect([first.status, first.tokensIn, first.tokensOut]).toEqual(["succeeded", 12, 3]);

    const silent = await serve(() => ({ json: say("Done.") }));
    stubs.push(silent);
    const b = trio();
    const second = await new Engine(fakeHost(b.team, silent.url)).start(b.nova.id, "Say done.", "task").done;
    expect(["tokensIn" in second, "tokensOut" in second]).toEqual([false, false]);

    const anthropic = await serve(() => ({ json: { ...claude("end_turn", [{ type: "text", text: "Done." }]), usage: { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 5 } } }));
    stubs.push(anthropic);
    const c = trio("anthropic", "claude-haiku-5-5");
    const third = await new Engine(fakeHost(c.team, anthropic.url)).start(c.nova.id, "Say done.", "task").done;
    expect([third.status, third.tokensIn, third.tokensOut]).toEqual(["succeeded", 60, 5]);
  });
});

describe("spec section 62: the theme", () => {
  it("is Light until the owner chooses", () => {
    const read = (settings: unknown) => readData(JSON.stringify({ version: 1, items: [], lists: [], settings })).settings.theme;
    expect(defaultSettings.theme).toBe("light");
    expect([read(undefined), read({}), read({ theme: "system" }), read({ theme: "light" }), read({ theme: "dark" }), read({ theme: "sepia" })]).toEqual(["light", "light", "system", "light", "dark", "light"]);
  });
});
