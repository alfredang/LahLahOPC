// A2A teams speak the A2A protocol (spec section 76): the test vectors, a team that asks back, and the protocol over real HTTP.
import { afterEach, describe, expect, it } from "vitest";
import { startHookServer, type HookServer } from "../electron/hookServer";
import { OUTSIDE_ANSWER, agentCard, answerA2A, askOutside, askedBack, cardAddress, fetchCard, inputRequired, reachableAgents, readCard, readOutcome, stateOf, stateOfCard, taskLine, taskOf, type A2AHost } from "../shared/workforce/a2a";
import { Engine } from "../shared/workforce/engine";
import { agentsOffModel, coordinator, emptyTeam, memberProblem, newMember, newSkill, parseTeam, serializeTeam } from "../shared/workforce/team";
import { teamField } from "../shared/workforce/teams";
import { STOPPED, type Member, type Run, type Team } from "../shared/workforce/types";
import { sameSecret } from "../shared/workforce/webhooks";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, type Seen, type Stub } from "./stub";

const open: { close(): Promise<void> }[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((s) => s.close())); });
const provider = async (handler: (req: Seen) => unknown): Promise<Stub> => { const s = await serve(handler as never); open.push(s); return s; };
const agent = (id: string, patch: Partial<Member> = {}): Member => newMember("agent", { id, name: id[0].toUpperCase() + id.slice(1), managerId: "ceo", model: { provider: "openai", model: "stub-model", effort: "" }, ...patch });
const ceo = newMember("human", { id: "ceo", name: "Ann" });
const a2aTeam = (...members: Member[]): Team => ({ ...emptyTeam(), mode: "a2a", members: [ceo, ...members] });
const isAgent = (req: Seen, name: string) => systemOf(req).startsWith(`You are ${name}`);
const run = (id: string, patch: Partial<Run> = {}): Run => ({ id, parentRunId: null, memberId: "nova", origin: "a2a", input: "Hi", output: "Done.", status: "succeeded", error: "", steps: [], startedAt: "2027-01-01T08:00:00Z", endedAt: "2027-01-01T08:01:00Z", a2a: { context: "c1", task: id, message: `m-${id}` }, ...patch });

describe("words and states", () => {
  it("finds the question of an answer that asks back", () => {
    for (const t of ["Input required: Which week?", "**Input required:** Which week?", " input REQUIRED:   Which week? "]) expect(inputRequired(t)).toBe("Which week?");
    for (const t of ["Input required:", "No input required: done.", "Done."]) expect(inputRequired(t)).toBeNull();
  });
  it("maps runs and cards to task states", () => {
    expect(stateOf(run("r", { status: "running" }))).toBe("TASK_STATE_WORKING");
    expect(stateOf(run("r", { output: "Input required: Who?" }))).toBe("TASK_STATE_INPUT_REQUIRED");
    expect(stateOf(run("r"))).toBe("TASK_STATE_COMPLETED");
    expect(stateOf(run("r", { status: "failed", error: STOPPED }))).toBe("TASK_STATE_CANCELED");
    expect(stateOf(run("r", { status: "failed", error: "No key" }))).toBe("TASK_STATE_FAILED");
    expect((["triage", "todo", "running", "review", "blocked", "done"] as const).map((s) => stateOfCard(s).slice(11))).toEqual(["SUBMITTED", "SUBMITTED", "WORKING", "WORKING", "INPUT_REQUIRED", "COMPLETED"]);
    expect(taskLine(run("12345678-9abc", { output: "Input required: Who?" }))).toBe("A2A task 12345678 · Needs an answer");
    expect(taskLine({ ...run("r"), a2a: undefined })).toBeNull();
  });
  it("builds the Task object", () => {
    const one = taskOf([run("r1")]);
    expect(one).toEqual({
      id: "r1", contextId: "c1", status: { state: "TASK_STATE_COMPLETED", timestamp: "2027-01-01T08:01:00.000Z" },
      artifacts: [{ artifactId: "r1-answer", name: "Answer", parts: [{ text: "Done.", mediaType: "text/markdown" }] }],
      history: [{ messageId: "m-r1", contextId: "c1", taskId: "r1", role: "ROLE_USER", parts: [{ text: "Hi", mediaType: "text/plain" }] }],
    });
    const two = [run("r1", { input: "Plan", output: "Input required: Which city?" }), run("r2", { input: "Singapore", a2a: { context: "c1", task: "r1", message: "m2" } })];
    expect(taskOf(two).history!.map((m) => [m.role, m.parts[0].text])).toEqual([["ROLE_USER", "Plan"], ["ROLE_AGENT", "Which city?"], ["ROLE_USER", "Singapore"]]);
    expect(taskOf(two, { historyLength: 1 }).history!.map((m) => m.messageId)).toEqual(["m2"]);
    expect("history" in taskOf(two, { historyLength: 0 })).toBe(false);
    const asks = taskOf(two.slice(0, 1));
    expect(asks.status).toMatchObject({ state: "TASK_STATE_INPUT_REQUIRED", message: { role: "ROLE_AGENT", messageId: "r1-reply", parts: [{ text: "Which city?" }] } });
    expect("artifacts" in asks).toBe(false);
  });
});

describe("agent cards", () => {
  it("say what an agent does, and never its instructions", () => {
    const nova = agent("nova", { role: "Researcher", responsibilities: "Finds facts", systemPrompt: "SECRET", soul: "SECRET", contact: "SECRET" });
    const card = agentCard(a2aTeam(nova), nova, "http://127.0.0.1:8765");
    expect(card).toMatchObject({ name: "Nova", description: "Researcher. Finds facts", supportedInterfaces: [{ url: "http://127.0.0.1:8765/a2a/nova", protocolBinding: "JSONRPC", protocolVersion: "1.0" }], skills: [{ id: "role", name: "Researcher", tags: ["agent"] }] });
    expect("provider" in card).toBe(false);
    expect(JSON.stringify(card)).not.toContain("SECRET");
    const skill = { ...newSkill(), id: "s1", name: "House Style", instructions: "SECRET" };
    const withSkill = agentCard({ ...a2aTeam(), skills: [skill] }, { ...nova, skillIds: ["s1"] }, "");
    expect(withSkill.skills).toEqual([{ id: "s1", name: "House Style", description: "House Style", tags: ["house-style"] }]);
    expect(JSON.stringify(withSkill)).not.toContain("SECRET");
    expect(agentCard(a2aTeam(), agent("x"), "").description).toBe("An AI agent.");
  });
  it("have an address", () => {
    expect(cardAddress("https://a.example")).toBe("https://a.example/.well-known/agent-card.json");
    expect(cardAddress(" https://a.example/ ")).toBe("https://a.example/.well-known/agent-card.json");
    expect(cardAddress("https://a.example/x/")).toBe("https://a.example/x/.well-known/agent-card.json");
    expect(cardAddress("https://a.example/c.json")).toBe("https://a.example/c.json");
    for (const bad of ["http://a.example", "ftp://a.example", "https://u:p@a.example", "a.example", ""]) expect(cardAddress(bad)).toBeNull();
  });
  it("lead to one interface on the same host", () => {
    const at = "https://a.example/.well-known/agent-card.json", i = (protocolBinding: string, protocolVersion: string, url = "https://a.example/rpc") => ({ protocolBinding, protocolVersion, url });
    expect(readCard({ name: "A", supportedInterfaces: [i("HTTP+JSON", "1.0", "https://a.example/rest"), i("JSONRPC", "1.0")] }, at).url).toBe("https://a.example/rpc");
    expect(() => readCard({ supportedInterfaces: [i("JSONRPC", "0.3")] }, at)).toThrow("does not offer A2A 1.0");
    expect(() => readCard({ url: "https://a.example", protocolVersion: "0.3.0" }, at)).toThrow("does not offer A2A 1.0");
    expect(() => readCard({ supportedInterfaces: [i("JSONRPC", "1.0", "https://evil.example/rpc")] }, at)).toThrow("another host (evil.example)");
    expect(() => readCard({ supportedInterfaces: [i("JSONRPC", "1.0", "http://a.example/rpc")] }, at)).toThrow("does not offer A2A 1.0");
  });
});

describe("what an outside agent answers", () => {
  const task = (state: string, more: object = {}, message?: object) => ({ task: { id: "t", contextId: "c", status: { state, ...(message ? { message } : {}) }, ...more } });
  it("is read from the artifacts, the status or the message", () => {
    expect(readOutcome(task("TASK_STATE_COMPLETED", { artifacts: [{ parts: [{ text: "A" }] }, { parts: [{ data: { n: 1 } }] }] }), "Bo")).toEqual({ text: 'A\n\n{"n":1}', remote: { task: "t", context: "c" } });
    expect(readOutcome(task("TASK_STATE_COMPLETED", {}, { parts: [{ text: "B" }] }), "Bo")).toMatchObject({ text: "B" });
    expect(readOutcome({ message: { role: "ROLE_AGENT", messageId: "m", parts: [{ text: "C" }] } }, "Bo")).toEqual({ text: "C" });
    expect(readOutcome(task("TASK_STATE_INPUT_REQUIRED", {}, { parts: [{ text: "Which one?" }] }), "Bo")).toMatchObject({ text: "Input required: Which one?" });
    expect(readOutcome(task("TASK_STATE_WORKING"), "Bo")).toEqual({ task: "t", context: "c" });
    expect(() => readOutcome(task("TASK_STATE_REJECTED", {}, { parts: [{ text: "Not my work" }] }), "Bo")).toThrow("Bo did not do it: Not my work");
    expect(() => readOutcome(task("TASK_STATE_FAILED"), "Bo")).toThrow("Bo did not do it.");
    expect(() => readOutcome(task("TASK_STATE_AUTH_REQUIRED"), "Bo")).toThrow("asks for a sign-in");
  });
});

describe("a message inside an A2A team", () => {
  it("keeps the conversation, goes on with the task that asked back, and starts a new one after it is done", async () => {
    const say3 = ["Input required: Which city?", "Done.", "Done again."];
    const messages = ["Plan the launch", "Singapore", "Now the next one"];
    const stub = await provider((req) => {
      if (isAgent(req, "Leo")) return { json: say(say3.shift()!) };
      const sent = toolMessages(req).length;
      return { json: sent < 3 ? toolCall("send_message", { to: "Leo", message: messages[sent] }) : say("All done.") };
    });
    const host = fakeHost(a2aTeam(agent("mia"), agent("leo", { managerId: "mia" })), stub.url);
    const top = await new Engine(host).start("mia", "Launch it", "task").done;
    expect(top).toMatchObject({ status: "succeeded", output: "All done." });
    expect("a2a" in top).toBe(false);
    const leo = host.runs.filter((r) => r.memberId === "leo").sort((a, b) => messages.indexOf(a.input) - messages.indexOf(b.input));
    expect(leo.map((r) => r.input)).toEqual(messages);
    expect(leo.map((r) => r.a2a!.context)).toEqual([top.id, top.id, top.id]);
    expect(leo.map((r) => r.a2a!.from)).toEqual(["mia", "mia", "mia"]);
    expect(leo.map((r) => r.a2a!.task)).toEqual([leo[0].id, leo[0].id, leo[2].id]);
    expect(leo.map((r) => r.a2a!.refs)).toEqual([undefined, undefined, [leo[0].id]]);
    const asked = stub.seen.filter((r) => r.path.endsWith("/chat/completions"));
    const toLeo = asked.filter((r) => isAgent(r, "Leo")).map(systemOf), toMia = asked.filter((r) => isAgent(r, "Mia"));
    expect(toLeo[0]).toContain('If you cannot finish without something only Mia knows, start your reply with "Input required:" and your question. Mia can then answer you.');
    expect(toLeo[0]).not.toContain("## Earlier in this conversation");
    expect(toLeo[1]).toContain("## Earlier in this conversation\nMia: Plan the launch\nYou: Input required: Which city?");
    expect(systemOf(toMia[0])).not.toContain("If you cannot finish without");
    expect(toolMessages(toMia[1])[0].content).toBe("Leo needs something from you before it can finish: Which city?\nAnswer with send_message to Leo.");
    expect(askedBack("Leo", "Which city?")).toBe(toolMessages(toMia[1])[0].content);
    expect(toolMessages(toMia[2])[1].content).toBe("Done.");
  });
});

/** The app's own A2A server over HTTP, in front of an engine with a stub model. */
async function server(team: Team, answer: (req: Seen) => unknown, token = "secret-token") {
  const stub = await provider(answer), host = fakeHost(team, stub.url), engine = new Engine({ ...host, allRuns: () => host.runs }), stops = new Map<string, AbortController>();
  let http: HookServer;
  const a2a: A2AHost = {
    team: () => team, runs: () => host.runs, token: () => token, base: () => `http://127.0.0.1:${http.port}`, same: sameSecret, now: () => new Date(),
    start: ({ member, crew, input, a2a, runId }) => {
      const stop = new AbortController();
      stops.set(runId, stop);
      return engine.start(member.id, input, "a2a", { ...teamField(crew), mode: "a2a", a2a, runId, signal: stop.signal }).done;
    },
    stop: (id) => stops.get(id)?.abort(),
  };
  http = await startHookServer(0, (req) => answerA2A(req, a2a));
  open.push(http);
  const base = a2a.base();
  const post = (body: unknown, headers: Record<string, string> = {}, id = "nova") => fetch(`${base}/a2a/${id}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "A2A-Version": "1.0", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const call = async (method: string, params: object = {}, headers: Record<string, string> = {}) => (await (await post({ jsonrpc: "2.0", id: 7, method, params }, headers)).json()) as any;
  return { base, post, call, host, stub };
}
const message = (text: string, more: object = {}, messageId: string = crypto.randomUUID()) => ({ message: { messageId, role: "ROLE_USER", parts: [{ text }], ...more } });

describe("reached from outside", () => {
  it("shows cards without a token and nothing else", async () => {
    const { base, post } = await server(a2aTeam(agent("nova", { role: "Researcher" }), agent("off", { enabled: false }), agent("far", { a2a: { url: "https://a.example" } })), () => ({ json: say("x") }));
    const card = await (await fetch(`${base}/a2a/nova/.well-known/agent-card.json`)).json() as any;
    expect(card).toMatchObject({ name: "Nova", supportedInterfaces: [{ url: `${base}/a2a/nova` }] });
    expect(await (await fetch(`${base}/.well-known/agent-card.json`)).json()).toEqual(card);
    for (const path of ["/a2a/off", "/a2a/far", "/a2a/ceo", "/a2a/nobody"]) expect((await fetch(`${base}${path}/.well-known/agent-card.json`)).status).toBe(404);
    expect((await fetch(`${base}/a2a/nova`)).status).toBe(404);
    const refused = await post({ jsonrpc: "2.0", id: 1, method: "ListTasks" }, { Authorization: "Bearer wrong" });
    expect([refused.status, refused.headers.get("www-authenticate"), await refused.text()]).toEqual([401, "Bearer", ""]);
    expect((await post({}, {}, "off")).status).toBe(404);
  });
  it("is only for teams of the type A2A", () => {
    expect(reachableAgents({ ...a2aTeam(agent("nova")), mode: "hub" })).toEqual([]);
    const team: Team = { ...a2aTeam(agent("nova"), agent("leo")), mode: "hub", teams: [{ id: "t1", name: "Sales", memberIds: ["leo"], mode: "a2a" }] };
    expect(reachableAgents(team).map((a) => [a.member.id, a.crew.id])).toEqual([["leo", "t1"]]);
  });
  it("answers the protocol's errors", async () => {
    const { post, call, host } = await server(a2aTeam(agent("nova")), () => ({ json: say("Done.") }));
    const code = async (body: unknown, headers?: Record<string, string>) => ((await (await post(body, headers)).json()) as any).error.code;
    expect(await code("{")).toBe(-32700);
    expect(await code([])).toBe(-32600);
    expect(await code({ jsonrpc: "2.0", id: 1, method: "ListTasks" }, { "A2A-Version": "" })).toBe(-32009);
    expect(await code({ jsonrpc: "2.0", id: 1, method: "ListTasks" }, { "A2A-Version": "0.3" })).toBe(-32009);
    expect((await call("tasks/get")).error.code).toBe(-32601);
    expect((await call("SendMessage", { message: { messageId: "m", role: "ROLE_USER", parts: [] } })).error.code).toBe(-32602);
    expect((await call("SendMessage", message("x", { role: "ROLE_AGENT" }))).error.code).toBe(-32602);
    expect((await call("SendMessage", message("x", { parts: [{ url: "https://a.example/f.pdf" }] }))).error.code).toBe(-32005);
    expect((await call("SendMessage", { ...message("x"), configuration: { taskPushNotificationConfig: { url: "https://a.example" } } })).error.code).toBe(-32003);
    expect((await call("SendMessage", message("x", { contextId: "a b" }))).error.code).toBe(-32602);
    expect((await call("SendStreamingMessage", message("x"))).error.code).toBe(-32004);
    const unknown = await call("GetTask", { id: "nope" });
    expect(unknown).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32001, message: "There is no such task.", data: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "TASK_NOT_FOUND", domain: "a2a-protocol.org" }] } });
    // The company's own work cannot be seen.
    host.runs.push(run("own", { origin: "message", a2a: { context: "c", task: "own", message: "m", from: "mia" } }), run("plain", { origin: "task", a2a: undefined }));
    expect((await call("GetTask", { id: "own" })).error.code).toBe(-32001);
    expect((await call("ListTasks")).result).toEqual({ tasks: [], nextPageToken: "", pageSize: 0, totalSize: 0 });
  });
  it("does a task, asks back, goes on with it, and lists it", async () => {
    const answers = ["Input required: Which city?", "Done.", "More."];
    const { call, host, stub } = await server(a2aTeam(agent("nova")), () => ({ json: say(answers.shift()!) }));
    const first = (await call("SendMessage", message("Plan", {}, "m1"))).result.task;
    expect(first.status).toMatchObject({ state: "TASK_STATE_INPUT_REQUIRED", message: { parts: [{ text: "Which city?" }] } });
    expect((await call("SendMessage", message("x", { taskId: first.id, contextId: "other" }))).error.code).toBe(-32602);
    const done = (await call("SendMessage", message("Singapore", { taskId: first.id }))).result.task;
    expect(done).toMatchObject({ id: first.id, contextId: first.contextId, status: { state: "TASK_STATE_COMPLETED" }, artifacts: [{ parts: [{ text: "Done." }] }] });
    expect(done.history).toHaveLength(3);
    expect(systemOf(stub.seen.at(-1)!)).toContain("## Earlier in this conversation\nThe caller: Plan\nYou: Input required: Which city?");
    expect(systemOf(stub.seen.at(-1)!)).toContain("something only the caller knows");
    expect((await call("SendMessage", message("x", { taskId: first.id }))).error.code).toBe(-32004);
    expect((await call("CancelTask", { id: first.id })).error.code).toBe(-32002);
    // The same message again is the same task, and no new run.
    expect((await call("SendMessage", message("Plan", {}, "m1"))).result.task.id).toBe(first.id);
    expect(host.runs).toHaveLength(2);
    const next = (await call("SendMessage", message("And then?", { contextId: first.contextId }))).result.task;
    expect(next.id).not.toBe(first.id);
    expect(host.runs.at(-1)!.a2a!.refs ?? host.runs[0].a2a!.refs).toEqual([first.id]);
    const page = (await call("ListTasks", { pageSize: 1 })).result;
    expect(page).toMatchObject({ pageSize: 1, totalSize: 2, nextPageToken: "1" });
    expect("artifacts" in page.tasks[0]).toBe(false);
    expect((await call("ListTasks", { pageToken: "1", includeArtifacts: true })).result).toMatchObject({ pageSize: 1, nextPageToken: "" });
    expect((await call("ListTasks", { status: "TASK_STATE_WORKING" })).result.totalSize).toBe(0);
    expect(host.runs.every((r) => r.origin === "a2a")).toBe(true);
  });
  it("answers at once when asked, and cancels", async () => {
    let free = () => {};
    const held = new Promise<void>((r) => { free = r; });
    const { call, host } = await server(a2aTeam(agent("nova")), async () => { await held; return { json: say("Late.") }; });
    const task = (await call("SendMessage", { ...message("Slow"), configuration: { returnImmediately: true } })).result.task;
    expect(task.status.state).toBe("TASK_STATE_WORKING");
    expect((await call("SendMessage", message("x", { taskId: task.id }))).error.code).toBe(-32004);
    expect((await call("CancelTask", { id: task.id })).result.status.state).toBe("TASK_STATE_CANCELED");
    await expect.poll(() => host.runs[0].status).toBe("failed");
    expect((await call("GetTask", { id: task.id })).result.status.state).toBe("TASK_STATE_CANCELED");
    free();
  });
});

describe("an outside agent in the team", () => {
  it("gets the text and nothing else, is asked again on the same task, and its answer is marked", async () => {
    const answers = ["Input required: Which size?", "Two hundred."];
    const far = await server(a2aTeam(agent("nova")), () => ({ json: say(answers.shift()!) }), "far-token");
    const messages = ["Print the flyers", "A5"];
    const stub = await provider((req) => { const n = toolMessages(req).length; return { json: n < 2 ? toolCall("send_message", { to: "Press", message: messages[n] }) : say("Ordered.") }; });
    const press = agent("press", { managerId: "mia", systemPrompt: "SECRET", a2a: { url: `${far.base}/a2a/nova` } });
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    const host = { ...fakeHost({ ...a2aTeam(agent("mia"), press), company: { name: "Acme SECRET", mission: "SECRET" } }, stub.url), outsideToken: () => "far-token" };
    const plain = host.fetch;
    host.fetch = ((url: string, init: RequestInit) => { if (String(url).startsWith(far.base)) seen.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body ?? "") }); return plain(url, init); }) as typeof fetch;
    const top = await new Engine(host).start("mia", "Flyers", "task").done;
    expect(top).toMatchObject({ status: "succeeded", output: "Ordered." });
    const runs = host.runs.filter((r) => r.memberId === "press").sort((a) => (a.input === messages[0] ? -1 : 1));
    expect(runs.map((r) => [r.status, r.output])).toEqual([["succeeded", "Input required: Which size?"], ["succeeded", "Two hundred."]]);
    expect(runs[0].a2a!.remote!.task).toBe(runs[1].a2a!.remote!.task);
    expect(far.host.runs).toHaveLength(2);
    const back = toolMessages(stub.seen.filter((r) => r.path.endsWith("/chat/completions")).at(-1)!).map((m: any) => m.content);
    expect(back[0]).toBe(`${OUTSIDE_ANSWER}\n\n${askedBack("Press", "Which size?")}`);
    expect(back[1]).toBe(`${OUTSIDE_ANSWER}\n\nTwo hundred.`);
    expect(seen.some((r) => r.body.includes("SECRET"))).toBe(false);
    // The card is read without the token; only the interface gets it.
    expect(seen.filter((r) => r.headers.Authorization).every((r) => r.url === `${far.base}/a2a/nova`)).toBe(true);
    expect(seen.find((r) => r.url.endsWith("agent-card.json"))!.headers.Authorization).toBeUndefined();
  }, 20_000);
  it("says what went wrong", async () => {
    const far = await server(a2aTeam(agent("nova")), () => ({ json: say("x") }), "right");
    const job = { name: "Press", url: `${far.base}/a2a/nova`, token: "wrong", text: "Hi", fetch, wait: async () => {} };
    await expect(askOutside(job)).rejects.toThrow("Press refused the access token. Set it on its page, under AI Model.");
    await expect(askOutside({ ...job, url: `${far.base}/a2a/nobody` })).rejects.toThrow("There is no agent card at");
    await expect(askOutside({ ...job, url: "http://a.example" })).rejects.toThrow("The address must start with https://.");
    await expect(fetchCard("http://127.0.0.1:9", fetch)).rejects.toThrow("The address could not be reached.");
  });
  it("gives up after 10 minutes and cancels", async () => {
    const calls: string[] = [];
    let now = 0;
    const fake = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith(".json")) return Response.json({ name: "P", supportedInterfaces: [{ url: "https://p.example/rpc", protocolBinding: "JSONRPC", protocolVersion: "1.0" }] });
      const { method, id } = JSON.parse(String(init!.body));
      calls.push(method);
      const task = { id: "t", contextId: "c", status: { state: "TASK_STATE_WORKING" } };
      return Response.json({ jsonrpc: "2.0", id, result: method === "SendMessage" ? { task } : task });
    }) as typeof fetch;
    await expect(askOutside({ name: "Press", url: "https://p.example", token: "", text: "Hi", fetch: fake, now: () => now, wait: async (ms) => { now += ms; } })).rejects.toThrow("Press did not finish within 10 minutes.");
    expect([calls[0], calls.at(-1)]).toEqual(["SendMessage", "CancelTask"]);
  });
  it("is kept in the team file, does not lead, and is left alone by Use for all agents", () => {
    const press = agent("press", { managerId: null, a2a: { url: " https://p.example " } }), nova = agent("nova");
    const team: Team = { ...a2aTeam(press, nova) };
    const back = parseTeam(serializeTeam(team)).members;
    expect(back.find((m) => m.id === "press")!.a2a).toEqual({ url: "https://p.example" });
    expect("a2a" in back.find((m) => m.id === "nova")!).toBe(false);
    expect(coordinator(team)?.id).toBe("nova");
    expect(coordinator(a2aTeam(press))?.id).toBe("press");
    expect(agentsOffModel(team, { provider: "anthropic", model: "x" } as never).map((m) => m.id)).toEqual(["nova"]);
    expect(memberProblem({ ...press, a2a: { url: "" } })).toBe("Type the address of the outside agent.");
    expect(memberProblem({ ...press, a2a: { url: "http://p.example" } })).toContain("https://");
    expect(memberProblem(press)).toBeNull();
  });
});
