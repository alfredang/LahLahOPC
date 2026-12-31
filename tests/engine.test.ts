// The engine against a fake provider: a local HTTP server that scripts model answers in the OpenAI
// format and in Claude's format (through the real Anthropic SDK). No real API, no real key.
import { afterEach, describe, expect, it } from "vitest";
import { Dispatcher, NEEDS_HUMAN, TIMED_OUT, TRIAGE_PROMPT } from "../shared/workforce/dispatcher";
import { CONSENT_NEEDED, Engine, HUMAN_APPROVES, MAX_MODEL_CALLS, TOO_DEEP } from "../shared/workforce/engine";
import { listModels } from "../shared/workforce/models";
import { COLLABORATION, KNOWLEDGE_INTRO, MEMORY_INTRO, REMEMBER_HINT, ceoText, systemPrompt } from "../shared/workforce/prompt";
import { providerInfo } from "../shared/workforce/providers";
import { addCard, emptyTeam, newCard, newConnector, newKnowledge, newMember, newSkill, newWebhook } from "../shared/workforce/team";
import { rulesText } from "../shared/workforce/memoryRules";
import { id8, type Team } from "../shared/workforce/types";
import { claude, fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Seen, type Stub } from "./stub";

let stubs: Stub[] = [];
const provider = async (handler: Parameters<typeof serve>[0]) => {
  const s = await serve(handler);
  stubs.push(s);
  return s;
};
afterEach(async () => {
  await Promise.all(stubs.map((s) => s.close()));
  stubs = [];
});
const chats = (s: Stub) => s.seen.filter((r) => r.path.endsWith("/chat/completions"));
const isAgent = (req: Seen, name: string) => systemOf(req).startsWith(`You are ${name},`);

/** "Using your memory" as a prompt has it when nobody changed the rules (spec section 56). */
const MEMORY_PART = `${REMEMBER_HINT}\n${rulesText(emptyTeam(), newMember("agent"))}`;

describe("spec section 10 (a): a hub run with a hand-off", () => {
  it("the coordinator delegates to a report, gets the answer back and replies", async () => {
    const { team, atlas, nova } = trio();
    const stub = await provider((req) => {
      if (isAgent(req, "Nova")) return { json: say("Nova: three facts about embers.") };
      return { json: toolMessages(req).length ? say("Final: embers are warm.") : toolCall("delegate_task", { to: "nova", task: "Find three facts about embers." }) };
    });
    const host = fakeHost(team, stub.url);
    const { runId, done } = new Engine(host).start(atlas.id, "Tell me about embers.", "task");
    const run = await done;

    expect(run).toMatchObject({ id: runId, status: "succeeded", output: "Final: embers are warm.", origin: "task", memberId: atlas.id, parentRunId: null, error: "" });
    expect(run.endedAt).toMatch(/Z$/);
    const child = host.runs.find((r) => r.parentRunId === run.id)!;
    expect(child).toMatchObject({ memberId: nova.id, origin: "delegate", status: "succeeded", input: "Find three facts about embers.", output: "Nova: three facts about embers." });
    expect(host.runs).toHaveLength(2);
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0]).toMatchObject({ kind: "handoff", title: "Delegated to Nova" });
    expect(run.steps[0].detail).toContain("Nova: three facts about embers.");

    const [first, novaCall, second] = chats(stub);
    // The wire format: bearer key, system first, no sampling or length fields, tools as functions.
    expect(first.headers.authorization).toBe("Bearer sk-test-dummy-key");
    expect(Object.keys(first.body).sort()).toEqual(["messages", "model", "tools"]);
    expect(first.body.model).toBe("stub-model");
    expect(first.body.messages.map((m: any) => m.role)).toEqual(["system", "user"]);
    expect(first.body.messages[1].content).toBe("Tell me about embers.");
    const names = first.body.tools.map((t: any) => t.function.name);
    // Spec section 17: every agent has its memory and skill tools, after the other built-in tools.
    expect(names).toEqual(["delegate_task", "board_list", "board_add", "board_update", "planner_list", "planner_add", "remember", "forget", "recall", "memory_read", "skill_read", "skill_save"]);
    expect(first.body.tools[0]).toEqual({ type: "function", function: { name: "delegate_task", description: expect.any(String), parameters: { type: "object", properties: { to: expect.any(Object), task: expect.any(Object) }, required: ["to", "task"] } } });
    // Nova has no reports: no delegate_task, and the "alone" collaboration text.
    expect(novaCall.body.tools.map((t: any) => t.function.name)).not.toContain("delegate_task");
    expect(systemOf(novaCall)).toContain(COLLABORATION.hubAlone);
    expect(systemOf(first)).toContain(COLLABORATION.hubWithReports);
    // The second call carries the assistant's tool call and one tool message with Nova's answer.
    expect(second.body.messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect(second.body.messages[3]).toEqual({ role: "tool", tool_call_id: second.body.messages[2].tool_calls[0].id, content: "Nova: three facts about embers." });
  });

  it("builds the system prompt in the spec's order", () => {
    const { team, atlas, nova } = trio();
    const skill = { ...newSkill(), name: "House style", instructions: "Write plainly." };
    const human = newMember("human", { name: "Sam", role: "Owner" });
    const t: Team = { ...team, skills: [skill], members: [human, { ...atlas, managerId: human.id, systemPrompt: "Run the team.", skillIds: [skill.id] }, nova, { ...team.members[2], kind: "human", role: "" }] };
    const now = new Date(2026, 11, 24, 9, 0);
    // Spec section 17: who everyone works for comes before the team, and the chart is the CEO's to change (section 16).
    const CHART = "The CEO is a person, Sam. Only they decide who is on the team and who reports to whom. You may suggest a change to the org chart; never present one as made.";
    expect(ceoText(t)).toMatch(/^## Working for Sam\nSam runs this company/);
    expect(systemPrompt(t, t.members[1], now)).toBe([
      "You are Atlas, Coordinator at Acme.",
      "Company mission: Ship good work",
      "Run the team.",
      "## Skill: House style\nWrite plainly.",
      ceoText(t),
      `## Your team\nYou report to Sam (Owner).\nYour direct reports: Nova (Researcher), Quill [human]\n${CHART}`,
      COLLABORATION.hubWithReports,
      MEMORY_PART,
      "Today is Thursday 24 December 2026.",
    ].join("\n\n"));
    // Spec section 11: the business profile, the soul and the memory, each in its place.
    const full: Team = { ...t, company: { ...t.company, vision: "A kite in every school.", revenueModel: "Class sets sold to schools each term.", about: "We sell kites to schools." }, members: t.members.map((m, i) => (i === 1 ? { ...m, soul: "# Atlas\nCalm and brief.", responsibilities: "- Every request is answered\n", knowledge: [newKnowledge("Price list", "Kite: S$20"), newKnowledge("Refunds", "Within 14 days.")], memory: [{ at: "2026-12-20T03:00:00Z", text: "The owner prefers short reports" }, { at: "2026-12-23T09:30:00Z", text: "Kites sell best in March." }] } : m)) };
    expect(systemPrompt(full, full.members[1], now)).toBe([
      "You are Atlas, Coordinator at Acme.",
      "## Your responsibilities\n- Every request is answered",
      "Company mission: Ship good work",
      "Company vision: A kite in every school.",
      "Company revenue model: Class sets sold to schools each term.",
      "## About the company\nWe sell kites to schools.",
      "## Your soul\n# Atlas\nCalm and brief.",
      "Run the team.",
      "## Skill: House style\nWrite plainly.",
      `## Your knowledge base\n${KNOWLEDGE_INTRO}\n- Price list\n- Refunds`,
      ceoText(full),
      `## Your memory\n${MEMORY_INTRO}\n- 2026-12-20: The owner prefers short reports\n- 2026-12-23: Kites sell best in March.`,
      `## Your team\nYou report to Sam (Owner).\nYour direct reports: Nova (Researcher), Quill [human]\n${CHART}`,
      COLLABORATION.hubWithReports,
      MEMORY_PART,
      "Today is Thursday 24 December 2026.",
    ].join("\n\n"));
    const bare: Team = { ...t, company: { name: "", mission: "" }, mode: "a2a" };
    expect(systemPrompt(bare, { ...human, kind: "agent", role: "" }, now)).toBe(["You are Sam.", ceoText(bare), `## Your team\nYou are at the top of the org chart.\nYour direct reports: Atlas (Coordinator)\n${CHART}`, COLLABORATION.a2a, MEMORY_PART, "Today is Thursday 24 December 2026."].join("\n\n"));
    expect(systemPrompt({ ...t, mode: "kanban" }, nova, now)).toContain(COLLABORATION.kanban);
  });

  it("a hand-off to a human becomes a to-do card on the board", async () => {
    const { team, atlas, quill } = trio();
    const withHuman: Team = { ...team, members: team.members.map((m) => (m.id === quill.id ? { ...m, kind: "human" } : m)) };
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("Asked Quill.") : toolCall("delegate_task", { to: quill.id, task: "Approve the budget\nIt is 40k." }) }));
    const host = fakeHost(withHuman, stub.url);
    const run = await new Engine(host).start(atlas.id, "Get the budget approved", "task").done;
    const card = host.current.cards[0];
    expect(card).toMatchObject({ title: "Approve the budget", detail: "Approve the budget\nIt is 40k.", status: "todo", assigneeId: quill.id, createdBy: atlas.id });
    expect(toolMessages(chats(stub)[1])[0].content).toBe(`Asked Quill. They will answer on the board (card ${id8(card.id)}).`);
    expect(run.status).toBe("succeeded");
    expect(host.runs).toHaveLength(1); // no run for a human
  });
});

describe("spec section 10 (b): an unknown name", () => {
  it('gets "No member called" and the run still succeeds', async () => {
    const { team, atlas } = trio();
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("I will do it myself.") : toolCall("delegate_task", { to: "Zed", task: "Anything" }) }));
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Go", "task").done;
    expect(toolMessages(chats(stub)[1])[0].content).toBe('No member called "Zed". You can reach: Nova, Quill.');
    expect(run).toMatchObject({ status: "succeeded", output: "I will do it myself." });
    expect(host.runs).toHaveLength(1);
  });

  it("a member cannot hand work to itself, and only direct reports are reachable in hub mode", async () => {
    const { team, atlas, nova } = trio();
    const deeper = newMember("agent", { name: "Deep", managerId: nova.id, model: nova.model });
    const calls = [{ to: "Atlas", task: "x" }, { to: "Deep", task: "x" }];
    const stub = await provider((req) => ({ json: toolMessages(req).length < calls.length ? toolCall("delegate_task", calls[toolMessages(req).length]) : say("ok") }));
    const host = fakeHost({ ...team, members: [...team.members, deeper] }, stub.url);
    await new Engine(host).start(atlas.id, "Go", "task").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    expect(results[0]).toBe("You cannot hand work to yourself.");
    expect(results[1]).toBe('No member called "Deep". You can reach: Nova, Quill.');
  });
});

describe("spec section 10 (c): the 12-call limit", () => {
  it("never makes a 13th model call and ends with the last text plus the note", async () => {
    const { team, atlas } = trio();
    let n = 0;
    const stub = await provider(() => {
      n++;
      const reply = toolCall("board_list", {});
      (reply.choices[0].message as any).content = `thinking ${n}`;
      return { json: reply };
    });
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Loop forever", "task").done;
    expect(chats(stub)).toHaveLength(12);
    expect(run.status).toBe("succeeded");
    expect(run.output).toBe("thinking 12\n\n(stopped after 12 steps)");
    expect(run.steps).toHaveLength(11); // the tools asked for in the 12th answer are not run
  });

  it("stops hand-offs at depth 3 and at 20 runs under one top-level run", async () => {
    // a2a: every agent messages Atlas' peer in a chain Atlas → Nova → Quill → Nova → (depth 3: refused)
    const { team, atlas } = trio();
    const a2a: Team = { ...team, mode: "a2a" };
    const next: Record<string, string> = { Atlas: "Nova", Nova: "Quill", Quill: "Nova" };
    const stub = await provider((req) => {
      const me = /^You are (\w+),/.exec(systemOf(req))![1];
      return { json: toolMessages(req).length ? say(`${me} done: ${toolMessages(req)[0].content}`) : toolCall("send_message", { to: next[me], message: "pass it on" }) };
    });
    const host = fakeHost(a2a, stub.url);
    const run = await new Engine(host).start(atlas.id, "Start", "task").done;
    expect(host.runs).toHaveLength(4); // depths 0, 1, 2, 3
    expect(run.output).toBe(`Atlas done: Nova done: Quill done: Nova done: ${TOO_DEEP}`);
    expect(systemOf(chats(stub)[0])).toContain(COLLABORATION.a2a);
    expect(chats(stub)[0].body.tools.map((t: any) => t.function.name)).toContain("send_message");

    // 25 hand-offs asked for in one turn each: only 20 child runs are made.
    const hub = trio();
    let asked = 0;
    const many = await provider((req) => {
      if (isAgent(req, "Nova")) return { json: say("ok") };
      return { json: asked++ < 11 ? { choices: [{ message: { role: "assistant", content: null, tool_calls: [0, 1, 2].map((i) => ({ id: `c${asked}_${i}`, type: "function", function: { name: "delegate_task", arguments: JSON.stringify({ to: "Nova", task: "t" }) } })) } }] } : say("done") };
    });
    const host2 = fakeHost(hub.team, many.url);
    await new Engine(host2).start(hub.atlas.id, "Fan out", "task").done;
    // After so many tool calls the agent also looks back once (spec section 17): that run is not one of the 20.
    expect(host2.runs.filter((r) => r.parentRunId && r.origin !== "review")).toHaveLength(20);
  });
});

describe("a hub team with several layers", () => {
  it("work goes down three layers below the coordinator, and a fourth is told to answer itself", async () => {
    const { team, atlas } = trio();
    const names = ["Ada", "Muse", "Quill", "Pixel", "Penny"];
    const members = names.map((name) => newMember("agent", { name, role: "Agent", model: atlas.model, builtinTools: [] }));
    members.forEach((m, i) => { m.managerId = i ? members[i - 1].id : null; });
    const stub = await provider((req) => {
      const me = /^You are (\w+),/.exec(systemOf(req))![1];
      const below = names[names.indexOf(me) + 1];
      if (!below) return { json: say(me) };
      return { json: toolMessages(req).length ? say(`${me} < ${toolMessages(req)[0].content}`) : toolCall("delegate_task", { to: below, task: "pass it on" }) };
    });
    const host = fakeHost({ ...team, members, coordinatorId: members[0].id }, stub.url);
    const run = await new Engine(host).start(members[0].id, "Start", "task").done;
    expect(run.output).toBe(`Ada < Muse < Quill < Pixel < ${TOO_DEEP}`);
    expect(host.runs).toHaveLength(4);
  });
});

describe("spec section 10 (d): board_update to done", () => {
  it("is refused while reviewBeforeDone is on, and allowed when it is off", async () => {
    const { team, nova } = trio();
    const card = newCard({ title: "Write the report", status: "running", assigneeId: nova.id });
    const script = (req: Seen) => ({ json: toolMessages(req).length ? say("finished") : toolCall("board_update", { card: id8(card.id), status: "done", comment: "All done" }) });

    const strict = await provider(script);
    const host = fakeHost(addCard({ ...team, mode: "kanban", reviewBeforeDone: true }, card), strict.url);
    const run = await new Engine(host).start(nova.id, "Do the card", "card").done;
    expect(toolMessages(chats(strict)[1])[0].content).toBe(HUMAN_APPROVES);
    expect(HUMAN_APPROVES).toMatch(/human approves/i);
    expect(host.current.cards[0]).toMatchObject({ status: "running", comments: [] });
    expect(run.status).toBe("succeeded");
    expect(systemOf(chats(strict)[0])).toContain(COLLABORATION.kanban);

    const relaxed = await provider(script);
    const host2 = fakeHost(addCard({ ...team, mode: "kanban", reviewBeforeDone: false }, card), relaxed.url);
    await new Engine(host2).start(nova.id, "Do the card", "card").done;
    expect(host2.current.cards[0]).toMatchObject({ status: "done", comments: [{ by: nova.id, text: "All done" }] });
  });

  it("agents can set todo, blocked and review, add cards and list the board", async () => {
    const { team, atlas, quill } = trio();
    const card = newCard({ title: "Old card", status: "triage" });
    const steps = [
      toolCall("board_add", { title: "Draft the post", detail: "500 words", assignee: "Quill" }),
      toolCall("board_add", { title: "Unowned" }),
      toolCall("board_update", { card: card.id, status: "running" }),
      toolCall("board_update", { card: id8(card.id), assignee: "quill", status: "todo", comment: "Over to Quill" }),
      toolCall("board_list", { status: "todo" }),
      toolCall("board_update", { card: "zzzzzzzz", comment: "?" }),
    ];
    const stub = await provider((req) => ({ json: steps[toolMessages(req).length] ?? say("ok") }));
    const host = fakeHost(addCard({ ...team, mode: "kanban" }, card), stub.url);
    await new Engine(host).start(atlas.id, "Organise", "card").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    const [, drafted, unowned] = host.current.cards;
    expect(results[0]).toBe(id8(drafted.id));
    expect(drafted).toMatchObject({ title: "Draft the post", detail: "500 words", status: "todo", assigneeId: quill.id, createdBy: atlas.id });
    expect(unowned).toMatchObject({ status: "triage", assigneeId: null });
    expect(results[2]).toMatch(/todo, blocked or review/);
    expect(host.current.cards[0]).toMatchObject({ status: "todo", assigneeId: quill.id, comments: [{ by: atlas.id, text: "Over to Quill" }] });
    expect(JSON.parse(results[4])).toEqual([
      { id: id8(card.id), title: "Old card", status: "todo", assignee: "Quill", lastComment: "Over to Quill" },
      { id: id8(drafted.id), title: "Draft the post", status: "todo", assignee: "Quill", lastComment: null },
    ]);
    expect(results[5]).toMatch(/No card "zzzzzzzz"/);
  });
});

describe("spec section 10 (e): the dispatcher", () => {
  it("moves a todo card to running, then to review with the result", async () => {
    const { team, nova } = trio();
    const card = newCard({ title: "Summarise the minutes", detail: "From Tuesday", status: "todo", assigneeId: nova.id });
    const stub = await provider(() => ({ json: say("Summary: all agreed.") }));
    const host = fakeHost(addCard({ ...team, mode: "kanban" }, card), stub.url);
    const dispatcher = new Dispatcher(host, new Engine(host));

    const started = dispatcher.tick();
    expect(started).toHaveLength(1);
    expect(host.current.cards[0]).toMatchObject({ status: "running", runningOn: "TEST-PC" });
    await Promise.all(started);
    expect(host.current.cards[0]).toMatchObject({ status: "review", result: "Summary: all agreed.", runningOn: "" });
    expect(host.runs[0]).toMatchObject({ origin: "card", memberId: nova.id, input: `Card ${id8(card.id)}: Summarise the minutes\nFrom Tuesday` });
    expect(dispatcher.tick()).toHaveLength(0); // nothing left to do
  });

  it("goes straight to done when reviewBeforeDone is off, and to blocked with the error when the run fails", async () => {
    const { team, nova } = trio();
    const ok = await provider(() => ({ json: say("x".repeat(9000)) }));
    const host = fakeHost(addCard({ ...team, mode: "kanban", reviewBeforeDone: false }, newCard({ title: "A", status: "todo", assigneeId: nova.id })), ok.url);
    await Promise.all(new Dispatcher(host, new Engine(host)).tick());
    expect(host.current.cards[0].status).toBe("done");
    expect(host.current.cards[0].result).toHaveLength(8000);

    const bad = await provider(() => ({ status: 500, json: { error: { message: "upstream is down" } } }));
    const host2 = fakeHost(addCard({ ...team, mode: "kanban" }, newCard({ title: "B", status: "todo", assigneeId: nova.id })), bad.url);
    await Promise.all(new Dispatcher(host2, new Engine(host2)).tick());
    expect(host2.current.cards[0]).toMatchObject({ status: "blocked", comments: [{ by: "system", text: "OpenAI 500: upstream is down" }] });
  });

  it("runs at most two cards at once, oldest first, and leaves cards for humans alone", async () => {
    const { team, nova, quill } = trio();
    const human = newMember("human", { name: "Sam" });
    const mk = (title: string, minute: number, assigneeId: string) => newCard({ title, status: "todo", assigneeId, createdAt: `2026-12-24T00:0${minute}:00Z` });
    let t: Team = { ...team, mode: "kanban", members: [...team.members, human] };
    for (const c of [mk("third", 3, nova.id), mk("first", 1, nova.id), mk("for Sam", 0, human.id), mk("second", 2, quill.id)]) t = addCard(t, c);
    const stub = await provider(() => ({ json: say("done") }));
    const host = fakeHost(t, stub.url);
    const dispatcher = new Dispatcher(host, new Engine(host));
    const started = dispatcher.tick();
    const status = () => Object.fromEntries(host.current.cards.map((c) => [c.title, c.status]));
    expect(status()).toEqual({ third: "todo", first: "running", "for Sam": "todo", second: "running" });
    expect(dispatcher.tick()).toHaveLength(0); // two are already running on this device
    await Promise.all(started);
    await Promise.all(dispatcher.tick());
    expect(status()).toEqual({ third: "review", first: "review", "for Sam": "todo", second: "review" });
  });

  it("triages one card at a time through the coordinator", async () => {
    const { team, quill } = trio();
    const card = newCard({ title: "Write a welcome note", status: "triage" });
    const stub = await provider((req) => {
      if (isAgent(req, "Quill")) return { json: say("Welcome aboard!") };
      return { json: toolMessages(req).length ? say("Assigned to Quill.") : toolCall("board_update", { card: id8(card.id), assignee: "Quill", comment: "Quill writes this." }) };
    });
    const host = fakeHost(addCard(addCard({ ...team, mode: "kanban" }, card), newCard({ title: "Second in line", status: "triage", createdAt: "2099-01-01T00:00:00Z" })), stub.url);
    const dispatcher = new Dispatcher(host, new Engine(host));
    await Promise.all(dispatcher.tick());
    expect(chats(stub)[0].body.messages[1].content).toBe(`${TRIAGE_PROMPT}\n\nCard ${id8(card.id)}: Write a welcome note`);
    // Still triage with an assignee → todo. The second triage card waited its turn.
    expect(host.current.cards[0]).toMatchObject({ status: "todo", assigneeId: quill.id });
    expect(host.current.cards[1].status).toBe("triage");
    await Promise.all(dispatcher.tick()); // Quill works the card; the second card is triaged
    expect(host.current.cards[0]).toMatchObject({ status: "review", result: "Welcome aboard!" });
  });

  it("blocks a triage card nobody was assigned to, and re-queues a run that timed out", async () => {
    const { team, nova } = trio();
    const stub = await provider(() => ({ json: say("I am not sure who should take this.") }));
    const stale = newCard({ title: "Stuck", status: "running", assigneeId: nova.id, runningOn: "OTHER-PC", updatedAt: "2026-12-24T01:29:00Z" });
    const fresh = newCard({ title: "Busy elsewhere", status: "running", assigneeId: nova.id, runningOn: "OTHER-PC", updatedAt: "2026-12-24T01:45:00Z" });
    let t = addCard({ ...team, mode: "kanban" }, newCard({ title: "Vague", status: "triage" }));
    t = addCard(addCard(t, stale), fresh);
    const host = fakeHost(t, stub.url); // the clock is 02:00Z
    const dispatcher = new Dispatcher(host, new Engine(host));
    const started = dispatcher.tick();
    // The stale card was queued again and, being a todo for an enabled agent, started in the same pass.
    expect(host.current.cards[1].comments.map((c) => c.text)).toEqual([TIMED_OUT]);
    expect(host.current.cards[1]).toMatchObject({ status: "running", runningOn: "TEST-PC" });
    expect(host.current.cards[2]).toMatchObject({ status: "running", runningOn: "OTHER-PC" });
    await Promise.all(started);
    expect(host.current.cards[0]).toMatchObject({ status: "blocked", comments: [{ by: "system", text: NEEDS_HUMAN }] });
  });

  it("does nothing outside Kanban mode or before consent", async () => {
    const { team, nova } = trio();
    const stub = await provider(() => ({ json: say("x") }));
    const card = newCard({ title: "A", status: "todo", assigneeId: nova.id });
    const hub = fakeHost(addCard(team, card), stub.url);
    expect(new Dispatcher(hub, new Engine(hub)).tick()).toHaveLength(0);
    const noConsent = fakeHost(addCard({ ...team, mode: "kanban" }, card), stub.url, { consented: false });
    expect(new Dispatcher(noConsent, new Engine(noConsent)).tick()).toHaveLength(0);
    expect(stub.seen).toHaveLength(0);
  });
});

describe("spec section 10 (f): provider errors", () => {
  it("a 401 fails the run with the Settings hint and no key in the message", async () => {
    const { team, atlas } = trio();
    // A careless API that echoes the key back in its error.
    const stub = await provider((req) => ({ status: 401, json: { error: { message: `Incorrect API key provided: ${String(req.headers.authorization).slice(7)}.` } } }));
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Hello", "task").done;
    expect(run.status).toBe("failed");
    expect(run.error).toBe("OpenAI 401: Incorrect API key provided: [key removed]. Check the API key in Providers ▸ AI models.");
    expect(JSON.stringify(host.runs)).not.toContain("sk-test-dummy-key");
    expect(chats(stub)).toHaveLength(1);
  });

  it("the same through the Anthropic SDK, and 403 gets the hint too", async () => {
    const { team, atlas } = trio("anthropic", "claude-opus-5-6");
    for (const [status, type] of [[401, "authentication_error"], [403, "permission_error"]] as const) {
      const stub = await provider(() => ({ status, json: { type: "error", error: { type, message: "invalid x-api-key" } } }));
      const host = fakeHost(team, stub.url);
      const run = await new Engine(host).start(atlas.id, "Hello", "task").done;
      expect(run).toMatchObject({ status: "failed", error: `Claude ${status}: invalid x-api-key Check the API key in Providers ▸ AI models.` });
      expect(JSON.stringify(host.runs)).not.toContain("sk-ant-test-dummy-key");
    }
  });

  it("a redirect is never followed, so the key does not travel to another address", async () => {
    for (const [id, model] of [["openai", "stub-model"], ["anthropic", "claude-opus-5-6"]] as const) {
      const elsewhere = await provider(() => ({ json: id === "openai" ? say("Hello from elsewhere") : claude("end_turn", [{ type: "text", text: "Hello from elsewhere" }]) }));
      const stub = await provider((req) => ({ status: 307, headers: { Location: `${elsewhere.url}${req.path}` }, text: "" }));
      const { team, atlas } = trio(id, model);
      const run = await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Hello", "task").done;
      expect(run.status).toBe("failed");
      expect(run.error).not.toContain("dummy-key");
      expect(elsewhere.seen).toHaveLength(0);
    }
  });

  it("other statuses give '<Provider> <status>: <message>' without the hint", async () => {
    const { team, atlas } = trio();
    const stub = await provider(() => ({ status: 429, json: { error: { message: "Rate limit reached" } } }));
    const run = await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Hello", "task").done;
    expect(run.error).toBe("OpenAI 429: Rate limit reached");
    const claudeStub = await provider(() => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "model: not found" } } }));
    const c = trio("anthropic", "claude-haiku-5-5");
    expect((await new Engine(fakeHost(c.team, claudeStub.url)).start(c.atlas.id, "Hello", "task").done).error).toBe("Claude 400: model: not found");
  });

  it("no key at all fails before any request", async () => {
    const { team, atlas } = trio();
    const stub = await provider(() => ({ json: say("never") }));
    const host = fakeHost(team, stub.url, { keys: {} });
    expect((await new Engine(host).start(atlas.id, "Hello", "task").done).error).toBe("Add a OpenAI API key in Providers ▸ AI models.");
    const c = trio("anthropic", "claude-opus-5-6");
    expect((await new Engine(fakeHost(c.team, stub.url, { keys: {} })).start(c.atlas.id, "Hello", "task").done).error).toBe("Add a Claude API key in Providers ▸ AI models.");
    expect(stub.seen).toHaveLength(0);
  });

  it("no consent means no model call", async () => {
    const { team, atlas } = trio();
    const stub = await provider(() => ({ json: say("never") }));
    const run = await new Engine(fakeHost(team, stub.url, { consented: false })).start(atlas.id, "Hello", "task").done;
    expect(run).toMatchObject({ status: "failed", error: CONSENT_NEEDED });
    expect(stub.seen).toHaveLength(0);
  });
});

describe("spec section 10 (g): OpenAI-format assistant messages", () => {
  it("an assistant message with reasoning_content is sent back unchanged", async () => {
    const { team, atlas } = trio("deepseek");
    const first = toolCall("planner_list", { days: 3 }, { reasoning_content: "Let me look at the planner first.", some_future_field: { a: [1, 2] } });
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("You are free.") : first }));
    const host = fakeHost(team, stub.url, { keys: { deepseek: "sk-deepseek-dummy" } });
    const run = await new Engine(host).start(atlas.id, "Am I free?", "task").done;
    expect(run.status).toBe("succeeded");
    const sentBack = chats(stub)[1].body.messages[2];
    expect(sentBack).toEqual(first.choices[0].message);
    expect(sentBack.reasoning_content).toBe("Let me look at the planner first.");
    expect(sentBack.some_future_field).toEqual({ a: [1, 2] });
  });

  it("a 400 that mentions reasoning_content is retried once without that field", async () => {
    const { team, atlas } = trio();
    const stub = await provider((req) => {
      const assistant = req.body.messages.find((m: any) => m.role === "assistant");
      if (assistant && "reasoning_content" in assistant) return { status: 400, json: { error: { message: "Unknown parameter: messages[2].reasoning_content" } } };
      return { json: assistant ? say("Done.") : toolCall("planner_list", {}, { reasoning_content: "hmm" }) };
    });
    const run = await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Go", "task").done;
    expect(run).toMatchObject({ status: "succeeded", output: "Done." });
    expect(chats(stub)).toHaveLength(3);
    expect(chats(stub)[2].body.messages[2]).not.toHaveProperty("reasoning_content");
    expect(chats(stub)[2].body.messages[2].tool_calls).toHaveLength(1);
  });

  it("arguments that are not JSON come back as that tool's result", async () => {
    const { team, atlas } = trio();
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("ok") : toolCall("planner_add", '{"title": "Broken') }));
    const run = await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Go", "task").done;
    expect(toolMessages(chats(stub)[1])[0].content).toMatch(/not valid JSON/);
    expect(run.status).toBe("succeeded");
  });
});

describe("Claude through the Anthropic SDK", () => {
  const messages = (s: Stub) => s.seen.filter((r) => r.path.startsWith("/v1/messages"));

  it("sends the spec's body and headers, returns content unchanged and one user message of tool results", async () => {
    const { team, atlas } = trio("anthropic", "claude-opus-5-6");
    const t: Team = { ...team, members: team.members.map((m) => (m.id === atlas.id ? { ...m, model: { ...m.model, effort: "high" } } : m)) };
    const thinking = { type: "thinking", thinking: "", signature: "sig-abc" };
    const uses = [
      { type: "tool_use", id: "toolu_1", name: "planner_add", input: { title: "Call Sam", kind: "task" } },
      { type: "tool_use", id: "toolu_2", name: "planner_add", input: { title: "No date", kind: "appointment" } },
    ];
    const stub = await provider((req) => ({ json: req.body.messages.length > 1 ? claude("end_turn", [{ type: "text", text: "Added." }, { type: "text", text: "One failed." }]) : claude("tool_use", [thinking, { type: "text", text: "Adding." }, ...uses]) }));
    const host = fakeHost(t, stub.url);
    const run = await new Engine(host).start(atlas.id, "Plan my day", "task").done;
    expect(run).toMatchObject({ status: "succeeded", output: "Added.\n\nOne failed." });
    expect(host.plannerData.items.map((i) => i.title)).toEqual(["Call Sam"]);

    const [first, second] = messages(stub);
    expect(first.method).toBe("POST");
    expect(first.headers["anthropic-version"]).toBe("2026-10-21");
    expect(first.headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
    expect(first.headers["content-type"]).toBe("application/json");
    const credential = first.headers["x-api-key"] ?? String(first.headers.authorization).replace(/^Bearer /, "");
    expect(credential).toBe("sk-ant-test-dummy-key");
    expect(first.body).toMatchObject({ model: "claude-opus-5-6", max_tokens: 16000, fallbacks: "default", output_config: { effort: "high" }, messages: [{ role: "user", content: "Plan my day" }] });
    expect(first.body.system).toContain("You are Atlas, Coordinator at Acme.");
    expect(first.body.tools[0]).toEqual({ name: "delegate_task", description: expect.any(String), input_schema: { type: "object", properties: expect.any(Object), required: ["to", "task"] } });
    for (const banned of ["temperature", "top_p", "top_k", "thinking", "tool_choice", "stream"]) expect(first.body, banned).not.toHaveProperty(banned);

    expect(second.body.messages).toHaveLength(3);
    expect(second.body.messages[1]).toEqual({ role: "assistant", content: [thinking, { type: "text", text: "Adding." }, ...uses] });
    expect(second.body.messages[2]).toEqual({ role: "user", content: [
      { type: "tool_result", tool_use_id: "toolu_1", content: 'Added the to-do "Call Sam".', is_error: false },
      { type: "tool_result", tool_use_id: "toolu_2", content: "An appointment needs a date (yyyy-MM-dd HH:mm).", is_error: true },
    ] });
  });

  it("leaves out effort and the fallback fields when they do not apply", async () => {
    const { team, atlas } = trio("anthropic", "claude-haiku-5-5");
    const stub = await provider(() => ({ json: claude("end_turn", [{ type: "text", text: "Hi." }]) }));
    await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Hi", "task").done;
    const [req] = messages(stub);
    expect(req.path).toBe("/v1/messages");
    expect(req.headers["anthropic-beta"]).toBeUndefined();
    for (const absent of ["fallbacks", "output_config", "betas"]) expect(req.body, absent).not.toHaveProperty(absent);
  });

  it("reads each stop reason the way the spec says", async () => {
    const { team, atlas } = trio("anthropic", "claude-sonnet-5-6");
    const outcome = async (stop: string, content: unknown[]) => {
      const stub = await provider(() => ({ json: claude(stop, content) }));
      return new Engine(fakeHost(team, stub.url)).start(atlas.id, "Go", "task").done;
    };
    expect(await outcome("refusal", [])).toMatchObject({ status: "failed", error: "The model declined this request." });
    expect(await outcome("max_tokens", [{ type: "text", text: "Half an ans" }])).toMatchObject({ status: "succeeded", output: "Half an ans\n\n(cut off at the length limit)" });
    expect(await outcome("stop_sequence", [{ type: "text", text: "A" }, { type: "text", text: "B" }])).toMatchObject({ status: "succeeded", output: "A\n\nB" });
    expect(await outcome("something_new", [{ type: "text", text: "Still an answer" }])).toMatchObject({ status: "succeeded", output: "Still an answer" });
  });

  it("stops after 12 calls here too", async () => {
    const { team, atlas } = trio("anthropic", "claude-fable-5-2");
    let n = 0;
    const stub = await provider(() => ({ json: claude("tool_use", [{ type: "text", text: `step ${++n}` }, { type: "tool_use", id: `toolu_${n}`, name: "board_list", input: {} }]) }));
    const run = await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Loop", "task").done;
    expect(messages(stub)).toHaveLength(12);
    expect(run.output).toBe("step 12\n\n(stopped after 12 steps)");
  });
});

describe("model lists, connectors and outgoing webhooks in a run", () => {
  it("loads model ids sorted, from /models with the key (OpenAI format) and /v1/models (Claude)", async () => {
    const stub = await provider((req) => (req.path.startsWith("/v1/models") && req.headers["anthropic-version"]
      ? { json: { data: [{ id: "claude-sonnet-5-6", type: "model", display_name: "S", created_at: "2026-01-01T00:00:00Z" }, { id: "claude-opus-5-6", type: "model", display_name: "O", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: "a", last_id: "b" } }
      : { json: { object: "list", data: [{ id: "zeta" }, { id: "alpha" }, { nope: 1 }] } }));
    expect(await listModels(providerInfo("openrouter")!, { apiKey: "k-1", baseUrl: `${stub.url}/api/v1/`, fetch })).toEqual(["alpha", "zeta"]);
    expect(stub.seen[0]).toMatchObject({ method: "GET", path: "/api/v1/models" });
    expect(stub.seen[0].headers.authorization).toBe("Bearer k-1");
    expect(await listModels(providerInfo("anthropic")!, { apiKey: "k-2", baseUrl: stub.url, fetch })).toEqual(["claude-opus-5-6", "claude-sonnet-5-6"]);
    const denied = await provider(() => ({ status: 401, json: { error: { message: "bad key k-1" } } }));
    await expect(listModels(providerInfo("kimi")!, { apiKey: "k-1", baseUrl: denied.url, fetch })).rejects.toThrow("Kimi 401: bad key [key removed] Check the API key in Providers ▸ AI models.");
  });

  it("offers a connector's tools as <slug>__<tool>, lists them once per top-level run, and survives a dead connector", async () => {
    let lists = 0;
    const mcp = await provider((req) => {
      const reply = (result: unknown) => ({ json: { jsonrpc: "2.0", id: req.body.id, result } });
      switch (req.body.method) {
        case "initialize": return reply({ protocolVersion: "2025-06-18" });
        case "tools/list": lists++; return reply({ tools: [{ name: "search", description: "Search pages", inputSchema: { type: "object", properties: { q: { type: "string" } } } }, { name: "bad name!", inputSchema: { type: "object" } }] });
        case "tools/call": return reply({ content: [{ type: "text", text: `3 pages about ${req.body.params.arguments.q}` }] });
        default: return { status: 202 };
      }
    });
    const good = { ...newConnector(), name: "My  Notion!", url: `${mcp.url}/mcp` };
    const dead = { ...newConnector(), name: "Dead", url: "http://127.0.0.1:9/mcp" };
    const off = { ...newConnector(), name: "Off", url: `${mcp.url}/mcp`, enabled: false };
    const { team, atlas, nova } = trio();
    const ids = [good.id, dead.id, off.id];
    const t: Team = { ...team, connectors: [good, dead, off], members: team.members.map((m) => ({ ...m, connectorIds: ids })) };
    const stub = await provider((req) => {
      const n = toolMessages(req).length;
      if (isAgent(req, "Nova")) return { json: n ? say("Nova found pages.") : toolCall("my_notion__search", { q: "ember" }) };
      return { json: n === 0 ? toolCall("my_notion__search", { q: "paper" }) : n === 1 ? toolCall("delegate_task", { to: "Nova", task: "Search too" }) : say("All found.") };
    });
    const host = fakeHost(t, stub.url, { connectorToken: (c) => (c.id === good.id ? "tok-9" : null) });
    const run = await new Engine(host).start(atlas.id, "Search", "task").done;
    expect(run).toMatchObject({ status: "succeeded", output: "All found." });
    const names = chats(stub)[0].body.tools.map((x: any) => x.function.name);
    expect(names).toContain("my_notion__search");
    expect(names.filter((x: string) => x.includes("__"))).toEqual(["my_notion__search"]); // the invalid name and the disabled connector are left out
    expect(toolMessages(chats(stub)[1])[0].content).toBe("3 pages about paper");
    expect(lists).toBe(1); // Atlas and Nova shared one tool list
    expect(mcp.seen.every((r) => r.headers.authorization === "Bearer tok-9")).toBe(true);
    expect(run.steps.find((s) => s.kind === "note")).toMatchObject({ title: 'Connector "Dead" is unavailable' });
    expect(nova.connectorIds).toEqual([]);
  });

  it("posts outgoing webhooks for a top-level run only, and a failed delivery never fails the run", async () => {
    const sink = await provider((req) => (req.path === "/down" ? { status: 503, json: {} } : { json: {} }));
    const { team, atlas, nova } = trio();
    const okHook = { ...newWebhook("out"), name: "Tell Slack", url: `${sink.url}/ok` };
    const downHook = { ...newWebhook("out"), name: "Broken", url: `${sink.url}/down` };
    const failOnly = { ...newWebhook("out"), name: "On failure", url: `${sink.url}/fail`, events: ["run.failed"] };
    const offHook = { ...newWebhook("out"), name: "Off", url: `${sink.url}/off`, enabled: false };
    const novaHook = { ...newWebhook("out"), name: "Nova's", url: `${sink.url}/nova` };
    const t: Team = { ...team, members: team.members.map((m) => (m.id === atlas.id ? { ...m, webhooks: [okHook, downHook, failOnly, offHook] } : m.id === nova.id ? { ...m, webhooks: [novaHook] } : m)) };
    const stub = await provider((req) => (isAgent(req, "Nova") ? { json: say("n") } : { json: toolMessages(req).length ? say("The answer.") : toolCall("delegate_task", { to: "Nova", task: "t" }) }));
    const host = fakeHost(t, stub.url, { webhookSecret: (id) => (id === okHook.id ? "s3cret" : null) });
    const run = await new Engine(host).start(atlas.id, "Question", "schedule").done;
    expect(run.status).toBe("succeeded");
    expect(sink.seen.map((r) => r.path).sort()).toEqual(["/down", "/ok"]);
    const ok = sink.seen.find((r) => r.path === "/ok")!;
    expect(ok.body).toMatchObject({ event: "run.succeeded", agent: { id: atlas.id, name: "Atlas" }, runId: run.id, origin: "schedule", input: "Question", output: "The answer." });
    expect(ok.headers["x-lahlah-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(run.steps.filter((s) => s.kind === "note").map((s) => s.title).sort()).toEqual(['Webhook "Broken" was not delivered', 'Webhook "Tell Slack" sent']);
  });

  it("planner tools read and write the planner", async () => {
    const { team, atlas } = trio();
    const steps = [toolCall("planner_add", { title: "Board meeting", kind: "appointment", date: "2026-12-28 10:00" }), toolCall("planner_add", { title: "Send minutes", kind: "task", date: "2026-12-29" }), toolCall("planner_add", { title: "Bad", kind: "task", date: "next week" }), toolCall("planner_list", { days: 500 })];
    const stub = await provider((req) => ({ json: steps[toolMessages(req).length] ?? say("ok") }));
    const host = fakeHost(team, stub.url, { clock: new Date(2026, 11, 24, 10, 0) });
    await new Engine(host).start(atlas.id, "Plan", "task").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    expect(results[0]).toBe('Added the appointment "Board meeting" for 2026-12-28 10:00.');
    expect(results[2]).toMatch(/yyyy-MM-dd/);
    expect(JSON.parse(results[3])).toEqual({ todos: [{ title: "Send minutes", due: "2026-12-29 23:59" }], appointments: [{ title: "Board meeting", at: "2026-12-28 10:00" }], days: 60 });
    expect(host.plannerData.items.map((i) => [i.title, i.kind, new Date(i.date!).getHours()])).toEqual([["Board meeting", "appointment", 10], ["Send minutes", "task", 23]]);
  });

  it("planner tools carry the project: an existing one by name, a new one created", async () => {
    const { team, atlas } = trio();
    const steps = [toolCall("planner_add", { title: "Book venue", kind: "task", project: " launch " }), toolCall("planner_add", { title: "Kick-off", kind: "appointment", date: "2026-12-28 10:00", project: "Website" }), toolCall("planner_add", { title: "Loose", kind: "task", project: "  " }), toolCall("planner_list", {})];
    const stub = await provider((req) => ({ json: steps[toolMessages(req).length] ?? say("ok") }));
    const host = fakeHost(team, stub.url, { clock: new Date(2026, 11, 24, 10, 0) });
    host.setTeam({ ...host.team(), projects: [{ id: "p1", name: "Launch" }] });
    await new Engine(host).start(atlas.id, "Plan", "task").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    // A to-do goes into a project of the team, which is made when there is none; an appointment has no project.
    expect(results.slice(0, 3)).toEqual(['Added the to-do "Book venue". Project: Launch.', 'Added the appointment "Kick-off" for 2026-12-28 10:00.', 'Added the to-do "Loose".']);
    expect([host.plannerData.lists, host.team().projects!.map((p) => p.name), host.plannerData.items.map((i) => i.projectId)]).toEqual([[], ["Launch"], ["p1", undefined, undefined]]);
    expect(JSON.parse(results[3])).toEqual({ todos: [{ title: "Book venue", project: "Launch" }, { title: "Loose" }], appointments: [{ title: "Kick-off", at: "2026-12-28 10:00" }], days: 7 });
  });

  it("remember saves a cleaned note to the agent's own memory, and the next task starts with it", async () => {
    const { team, atlas } = trio();
    const steps = [toolCall("remember", { note: "  The owner \n prefers short reports  " }), toolCall("remember", { note: "   " })];
    const stub = await provider((req) => ({ json: steps[toolMessages(req).length] ?? say("ok") }));
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Note this", "task").done;
    const results = toolMessages(chats(stub).at(-1)!).map((m) => m.content);
    expect(results).toEqual(["Saved to memory.", "Nothing to save: the note is empty."]);
    const saved = host.current.members.find((m) => m.id === atlas.id)!;
    // Spec section 17: an entry an agent saved carries its name in `by`.
    expect(saved.memory).toEqual([{ at: "2026-12-24T02:00:00Z", text: "The owner prefers short reports", by: "Atlas" }]);
    expect(host.current.members.filter((m) => m.memory?.length)).toHaveLength(1);
    expect(run.steps[0]).toMatchObject({ kind: "note", title: "Saved to memory", detail: "The owner prefers short reports" });
    await new Engine(host).start(atlas.id, "Again", "task").done;
    expect(systemOf(chats(stub).at(-1)!)).toContain(`## Your memory\n${MEMORY_INTRO}\n- 2026-12-24: The owner prefers short reports`);
  });
});

describe("spec section 40: the agent says which step of its job it is at", () => {
  const JOB = "Write the report.\n1. Read the data.\n2. Write it down.";
  it("a job with two steps has the tool, and its run keeps what was reported", async () => {
    const { team, nova } = trio();
    const steps = [toolCall("workflow_step", { step: 1 }), toolCall("workflow_step", { step: 2, note: "Halfway" }), toolCall("workflow_step", { step: 9 })];
    const stub = await provider((req) => ({ json: steps[toolMessages(req).length] ?? say("Done.") }));
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(nova.id, JOB, "jobnow", { job: "j1", jobName: "Report" }).done;
    expect([run.status, run.output, run.flow!.map((s) => [s.title, s.state, s.note])]).toEqual(["succeeded", "Done.", [["Read the data", "done", ""], ["Write it down", "running", "Halfway"]]]);
    const seen = chats(stub);
    expect(systemOf(seen[0]).endsWith("Say nothing about it in your answer.")).toBe(true);
    expect(systemOf(seen[0])).toContain("## The steps of this job\n");
    expect(toolMessages(seen.at(-1)!).map((m) => m.content)).toEqual(["Step 1 started: Read the data", "Step 2 started: Write it down", "There is no step 9. This job has 2 steps."]);
    // Notes of the run, not tool calls.
    expect(run.steps.slice(0, 2).map((s) => [s.kind, s.title])).toEqual([["note", "Step 1 started: Read the data"], ["note", "Step 2 started: Write it down"]]);
  });

  it("turns with nothing but reports do not use up the limit of model calls", async () => {
    const { team, nova } = trio();
    const stub = await provider(() => ({ json: toolCall("workflow_step", { step: 1 }) }));
    await new Engine(fakeHost(team, stub.url)).start(nova.id, JOB, "schedule", { job: "j1" }).done;
    expect(chats(stub)).toHaveLength(MAX_MODEL_CALLS + 4);
  });

  it("a job with one step, a task and a hand-over have no such tool", async () => {
    const { team, atlas, nova } = trio();
    const stub = await provider((req) => ({ json: isAgent(req, "Atlas") && !toolMessages(req).length ? toolCall("delegate_task", { to: "nova", task: JOB }) : say("ok") }));
    const engine = new Engine(fakeHost(team, stub.url));
    const one = await engine.start(nova.id, "Say hello.", "schedule", { job: "j1" }).done;
    const task = await engine.start(nova.id, JOB, "task").done;
    await engine.start(atlas.id, JOB, "schedule", { job: "j2" }).done;
    expect([one.flow!.map((s) => s.title), task.flow]).toEqual([["Nova does the work"], undefined]);
    const has = chats(stub).map((r) => [isAgent(r, "Atlas"), r.body.tools.some((t: any) => t.function.name === "workflow_step")]);
    expect(has).toEqual([[false, false], [false, false], [true, true], [false, false], [true, true]]);
  });
});
