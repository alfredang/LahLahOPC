// Running an agent (spec section 3): the system prompt, the tools it is offered, the model loop and
// its limits, the run record, and the outgoing webhooks when a top-level run ends.
//
// Nothing here knows about Electron. The host supplies the team, the planner, secrets and `fetch`.
import { galleryItem } from "./gallery";
import { McpClient, McpError, McpSignInError, mcpToolName, type McpSource, type McpTool, type McpToken } from "./mcp";
import { openConversation } from "./models";
import { plannerAdd, plannerList } from "./plannerTools";
import { isProgram } from "./program";
import { systemPrompt } from "./prompt";
import { findKnowledge, searchKnowledge } from "./knowledge";
import { skillsOf } from "./library";
import { EVERYONE, crewById, reachable, teamField, type Crew } from "./teams";
import { ProviderError, missingKey, providerInfo, scrub, type ToolAnswer, type ToolCall, type ToolDef } from "./providers";
import { addCard, addMemory, allowedUrl, commentCard, findCard, findMember, isStatus, memberName, newCard, patchCard } from "./team";
import { cut, id8, iso, type Ask, type Card, type Connector, type Member, type Mode, type Origin, type ProviderId, type Run, type RunStep, type Team } from "./types";
import { outgoingBody, sendOutgoing } from "./webhooks";
import type { PlannerData } from "../types";

export const MAX_MODEL_CALLS = 12;
export const MAX_DEPTH = 3;
export const MAX_CHILD_RUNS = 20;
const STEP_MAX = 4000;
/** A connector with more tools than this is offered as a search and a call: every tool's description goes to the model each time. */
export const LIST_LIMIT = 60;
const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

export const CONSENT_NEEDED = "Agents are waiting for your consent. Agree in Settings ▸ Workforce before any task is sent to a model provider.";
export const TOO_DEEP = "Too many hand-offs in a row. Answer with what you have.";
export const TOO_MANY_RUNS = "Too many runs for one task. Answer with what you have.";
export const STOPPED = "You stopped this task.";
export const HUMAN_APPROVES = "A human approves finished cards. Set the status to review instead of done.";

export const SAID_NO = "The person said no. Nothing was done. Do not try this again; say in your answer what you wanted to do.";
export const NO_ANSWER = "No one answered within 10 minutes. Nothing was done. Do not try this again; say in your answer what is waiting for their yes.";

export interface EngineHost {
  team(): Team;
  setTeam(team: Team): void;
  planner(): PlannerData;
  setPlanner(data: PlannerData): void;
  addRun(run: Run): void;
  updateRun(run: Run): void;
  /** A top-level run and its webhooks are done. */
  finished?(run: Run): void;
  /** The key is used for the request and nothing else; it is never stored on a run or logged. */
  provider(id: ProviderId): { apiKey: string | null; baseUrl: string };
  connectorToken(connector: Connector): McpToken;
  /** A connector that is a program on this computer; throws McpError when it is not set up here. */
  program(connector: Connector): McpSource;
  /** True when the person lets agents run this tool without asking. */
  mayRun(connectorId: string, tool: string): boolean;
  /** Waits for the person's answer to one call. No answer in 10 minutes is "late". */
  ask(ask: Omit<Ask, "id" | "at">): Promise<"yes" | "no" | "late">;
  webhookSecret(webhookId: string): string | null;
  consent(): boolean;
  fetch: typeof fetch;
  now(): Date;
  /** True for a card of the whole company that goes through the board although its structure is another one. */
  onBoard?(cardId: string): boolean;
  keepOnBoard?(cardId: string): void;
  deviceName: string;
  appVersion: string;
}

/** A failure with a message written for the admin. */
export class RunFailure extends Error {}

interface ToolOutcome { text: string; isError: boolean; title?: string; detail?: string }
interface Tool { def: ToolDef; kind: RunStep["kind"]; run(input: Record<string, unknown>): Promise<ToolOutcome> | ToolOutcome }
interface McpEntry { client: McpSource; tools: McpTool[] }
/** What the runs under one top-level run share. */
interface Tree extends Work { /** Who the top-level run is of. */ memberId: string; children: number; mcp: Map<string, Promise<McpEntry>> }
/**
 * What a task is for: its team (none: the whole company), a structure picked for it alone, and its to-do.
 * `direct` is a task given to one agent and not a team; with `alone` it can hand nothing to anyone.
 */
export interface Work { teamId?: string; mode?: Mode; itemId?: string; direct?: boolean; alone?: boolean; /** Ends the task, with everything under it. */ signal?: AbortSignal }

const ok = (text: string, title?: string): ToolOutcome => ({ text, isError: false, title });
const err = (text: string, title?: string): ToolOutcome => ({ text, isError: true, title });
const names = (members: Member[]) => members.map((m) => m.name).join(", ") || "no one";
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });
const s = (description: string) => ({ type: "string", description });

/** The tools that match a search best: a word in the name counts more than one in the description. */
export function findTools(query: string, tools: McpTool[]): McpTool[] {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
  const score = (t: McpTool) => words.reduce((n, w) => n + (t.name.toLowerCase().includes(w) ? 3 : 0) + (t.description.toLowerCase().includes(w) ? 1 : 0), 0);
  return tools.map((t) => ({ t, n: score(t) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.t);
}

/** The fixed tool definitions of spec section 3. */
export const TOOL_DEFS = {
  delegate_task: { name: "delegate_task", description: "Hand a task to one of your direct reports and get their answer back.", schema: schema({ to: s("The direct report's name or id."), task: s("What they should do, with everything they need to know.") }, ["to", "task"]) },
  send_message: { name: "send_message", description: "Send a message to any other team member and get their reply.", schema: schema({ to: s("The team member's name or id."), message: s("The message, with everything they need to know.") }, ["to", "message"]) },
  board_list: { name: "board_list", description: "List the cards on the team board.", schema: schema({ status: s("Only cards with this status: triage, todo, running, blocked, review or done.") }, []) },
  board_add: { name: "board_add", description: "Add a card to the team board for follow-up work.", schema: schema({ title: s("A short title."), detail: s("What needs doing."), assignee: s("The name or id of the team member who should do it.") }, ["title"]) },
  board_update: { name: "board_update", description: "Update a card: add a comment, change its status (todo, blocked or review) or assign it.", schema: schema({ card: s("The card's id (the first 8 characters are enough)."), status: s("todo, blocked or review."), assignee: s("The name or id of a team member."), comment: s("A progress note.") }, ["card"]) },
  planner_list: { name: "planner_list", description: "Read the planner: open to-dos and the coming appointments. An item that belongs to a project has its name in `project`.", schema: schema({ days: { type: "integer", description: "How many days of appointments to include (default 7, at most 60)." } }, []) },
  planner_add: { name: "planner_add", description: "Add a to-do or an appointment to the planner. `project` is optional: the name of the project the item belongs to; a name no project has yet creates the project.", schema: schema({ title: s("What it is."), kind: { type: "string", enum: ["task", "appointment"] }, date: s("Local time as yyyy-MM-dd or yyyy-MM-dd HH:mm. An appointment needs one."), project: s("The project's name.") }, ["title", "kind"]) },
  skill_read: { name: "skill_read", description: "Open one of your skills and get its instructions.", schema: schema({ name: s("The skill's name.") }, ["name"]) },
  knowledge_read: { name: "knowledge_read", description: "Open one text of your knowledge base.", schema: schema({ title: s("The text's title or id.") }, ["title"]) },
  knowledge_search: { name: "knowledge_search", description: "Search your knowledge base by words. Returns the passages that match best, each with the title of its text.", schema: schema({ query: s("The words to look for.") }, ["query"]) },
  remember: { name: "remember", description: "Save one short note to your own long-term memory. You will see your notes at the start of every later task.", schema: schema({ note: s("The fact to keep, in one or two sentences.") }, ["note"]) },
} satisfies Record<string, ToolDef>;

export class Engine {
  constructor(private host: EngineHost) {}

  /**
   * Starts a top-level run. The run record exists as soon as this returns; `done` settles when the
   * run and its outgoing webhooks have finished, and never rejects (a failure is on the record).
   */
  start(memberId: string, input: string, origin: Origin, work: Work = {}): { runId: string; done: Promise<Run> } {
    const run = this.open(memberId, input, origin, null, work);
    const tree: Tree = { ...work, memberId, children: 0, mcp: new Map() };
    const done = this.execute(run, 0, tree).then(() => this.announce(run)).catch(() => {}).then(() => {
      this.host.finished?.(run);
      return run;
    });
    return { runId: run.id, done };
  }

  private open(memberId: string, input: string, origin: Origin, parentRunId: string | null, { teamId, itemId, direct }: Work): Run {
    const run: Run = { id: crypto.randomUUID(), parentRunId, memberId, origin, input, output: "", status: "running", error: "", steps: [], startedAt: iso(this.host.now()), endedAt: null, ...(itemId ? { itemId } : {}), ...(teamId ? { teamId } : {}), ...(direct ? { direct } : {}) };
    this.host.addRun(run);
    return run;
  }

  /** The team and structure of a task, as they are now. */
  private work(tree: Tree): { crew: Crew; mode: Mode } {
    const crew = crewById(this.host.team(), tree.teamId);
    if (tree.alone) return { crew: { ...crew, members: crew.members.filter((m) => m.id === tree.memberId) }, mode: "hub" };
    return { crew, mode: tree.mode ?? crew.mode };
  }

  private step(run: Run, kind: RunStep["kind"], title: string, detail: string) {
    run.steps.push({ at: iso(this.host.now()), kind, title, detail: cut(detail, STEP_MAX) });
    this.host.updateRun(run);
  }

  private async execute(run: Run, depth: number, tree: Tree): Promise<void> {
    let apiKey = "";
    const { signal } = tree;
    const stopped = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new RunFailure(STOPPED)), { once: true }));
    stopped.catch(() => {});
    try {
      const team = this.host.team();
      const member = team.members.find((m) => m.id === run.memberId);
      if (!member) throw new RunFailure("That team member no longer exists.");
      if (member.kind !== "agent") throw new RunFailure(`${member.name} is a human, so the app cannot run tasks for them.`);
      if (!member.enabled) throw new RunFailure(`${member.name} is switched off.`);
      if (!this.host.consent()) throw new RunFailure(CONSENT_NEEDED);
      const info = providerInfo(member.model.provider);
      if (!info) throw new RunFailure(`${member.name} uses a model provider this app does not know ("${member.model.provider}").`);
      const access = this.host.provider(info.id);
      if (!access.apiKey) throw new RunFailure(missingKey(info));
      apiKey = access.apiKey;
      if (!member.model.model.trim()) throw new RunFailure(`Choose a model for ${member.name} in the member editor.`);
      if (!allowedUrl(access.baseUrl)) throw new RunFailure(`The ${info.label} base URL in Settings ▸ AI models must start with https://.`);

      const tools = await this.tools(run, member, team, depth, tree);
      if (signal?.aborted) throw new RunFailure(STOPPED);
      const conversation = openConversation(info, { apiKey, baseUrl: access.baseUrl, fetch: this.host.fetch }, {
        model: member.model.model.trim(),
        effort: info.id === "anthropic" ? member.model.effort : "",
        system: systemPrompt(team, member, this.host.now(), this.work(tree)),
        tools: [...tools.values()].map((t) => t.def),
        input: run.input,
      });

      let calls = 0;
      let lastText = "";
      for (;;) {
        const turn = await Promise.race([conversation.next(), stopped]);
        calls++;
        if (turn.type === "refusal") throw new RunFailure("The model declined this request.");
        if (turn.type === "answer") {
          run.output = turn.text;
          break;
        }
        if (turn.text.trim()) lastText = turn.text;
        if (calls >= MAX_MODEL_CALLS) {
          // The limit: no further model call, so the tools asked for in this last turn are not run either.
          run.output = `${lastText}${lastText ? "\n\n" : ""}(stopped after ${MAX_MODEL_CALLS} steps)`;
          break;
        }
        const answers: ToolAnswer[] = [];
        for (const call of turn.calls) {
          if (signal?.aborted) break;
          answers.push(await this.call(run, tools, call));
        }
        if (signal?.aborted) throw new RunFailure(STOPPED);
        conversation.answer(answers);
      }
      run.status = "succeeded";
    } catch (e) {
      run.status = "failed";
      run.error = e instanceof RunFailure || e instanceof ProviderError ? e.message : scrub(`The app hit a problem while running this agent: ${cut(String((e as Error)?.message ?? e), 300)}`, apiKey);
    }
    run.endedAt = iso(this.host.now());
    this.host.updateRun(run);
  }

  /** Runs one tool call. A tool that fails gives its error as the result; it never fails the run. */
  private async call(run: Run, tools: Map<string, Tool>, call: ToolCall): Promise<ToolAnswer> {
    const tool = tools.get(call.name);
    let outcome: ToolOutcome;
    if (call.inputError) outcome = err(call.inputError);
    else if (!tool) outcome = err(`There is no tool called "${call.name}".`);
    else {
      try {
        outcome = await tool.run(call.input);
      } catch (e) {
        outcome = err(e instanceof McpError ? e.message : `The tool failed: ${cut(String((e as Error)?.message ?? e), 300)}`);
      }
    }
    this.step(run, tool?.kind ?? "tool", outcome.title ?? call.name, outcome.detail ?? `${JSON.stringify(call.input)}\n${outcome.isError ? "Error: " : "→ "}${outcome.text}`);
    return { id: call.id, content: outcome.text, isError: outcome.isError };
  }

  private async tools(run: Run, member: Member, team: Team, depth: number, tree: Tree): Promise<Map<string, Tool>> {
    const tools = new Map<string, Tool>();
    const add = (def: ToolDef, kind: RunStep["kind"], fn: Tool["run"]) => tools.set(def.name, { def, kind, run: fn });

    const { crew, mode } = this.work(tree), reach = reachable(member, crew, mode);
    // In a task of one team, the tool says who is on it.
    const named = (def: ToolDef, what: string): ToolDef => (crew.id === EVERYONE ? def : { ...def, description: `${what} You can reach: ${names(reach)}.` });
    if (mode === "hub" && reach.length > 0) add(named(TOOL_DEFS.delegate_task, "Hand a task to a member of your team and get their answer back."), "handoff", (i) => this.handOff(run, member, depth, tree, "delegate", i.to, i.task));
    if (mode === "a2a") add(named(TOOL_DEFS.send_message, "Send a message to a member of this task's team and get their reply."), "handoff", (i) => this.handOff(run, member, depth, tree, "message", i.to, i.message));
    if (mode === "kanban" || member.builtinTools.includes("board")) {
      add(TOOL_DEFS.board_list, "tool", (i) => this.boardList(tree, i));
      add(TOOL_DEFS.board_add, "tool", (i) => this.boardAdd(member, tree, i));
      add(TOOL_DEFS.board_update, "tool", (i) => this.boardUpdate(member, tree, i));
    }
    if (member.builtinTools.includes("planner")) {
      add(TOOL_DEFS.planner_list, "tool", (i) => ok(plannerList(this.host.planner(), i.days, this.host.now().getTime())));
      add(TOOL_DEFS.planner_add, "tool", (i) => {
        const r = plannerAdd(this.host.planner(), i, this.host.now().getTime());
        if (!r.ok) return err(r.error);
        this.host.setPlanner(r.data);
        return ok(r.message);
      });
    }
    add(TOOL_DEFS.remember, "note", (i) => {
      const saved = addMemory(this.host.team(), member.id, i.note, iso(this.host.now()));
      if (!saved) return err("Nothing to save: the note is empty.");
      this.host.setTeam(saved.team);
      return { text: "Saved to memory.", isError: false, title: "Saved to memory", detail: saved.note.text };
    });
    const { whole, listed } = skillsOf(team, member), skills = [...whole, ...listed];
    if (listed.length) add(TOOL_DEFS.skill_read, "tool", (i) => {
      const name = text(i.name).toLowerCase(), skill = skills.find((x) => x.name.trim().toLowerCase() === name);
      return skill ? ok(skill.instructions) : err(`No skill with that name. You have: ${skills.map((x) => x.name).join(", ")}.`);
    });
    const texts = member.knowledge ?? [];
    if (texts.length) {
      const titles = texts.map((k) => k.title).join(", ");
      add(TOOL_DEFS.knowledge_read, "tool", (i) => {
        const found = findKnowledge(texts, text(i.title) || text(i.id));
        return found ? ok(found.text) : err(`No entry with that title. You have: ${titles}.`);
      });
      add(TOOL_DEFS.knowledge_search, "tool", (i) => {
        const hits = searchKnowledge(texts, text(i.query));
        return ok(hits.length ? hits.map((h) => `## ${h.title}\n${h.text}`).join("\n\n") : "Nothing in your knowledge base matches.");
      });
    }
    for (const id of member.connectorIds) {
      const connector = team.connectors.find((c) => c.id === id && c.enabled);
      if (!connector) continue;
      try {
        // One connection and one tool list per connector for the whole top-level run.
        let entry = tree.mcp.get(connector.id);
        if (!entry) tree.mcp.set(connector.id, (entry = this.connect(connector)));
        const { client, tools: remote } = await entry;
        if (remote.length > LIST_LIMIT) {
          add({ name: mcpToolName(connector.name, "find_tools"), description: `${connector.name} has ${remote.length} tools. Search them by what you want to do. Returns the best matches with their inputs.`, schema: schema({ query: s("What you want to do, in a few words.") }, ["query"]) }, "tool", (i) => {
            const found = findTools(text(i.query), remote);
            return ok(JSON.stringify({ tools: found.slice(0, 6).map((t) => ({ name: t.name, description: cut(t.description, 600), inputs: t.inputSchema })), alsoMatching: found.slice(6, 26).map((t) => t.name) }));
          });
          add({ name: mcpToolName(connector.name, "use_tool"), description: `Runs one of ${connector.name}'s tools found with find_tools.`, schema: schema({ name: s("The tool's name."), arguments: { type: "object", description: "Its inputs, as find_tools describes them." } }, ["name"]) }, "tool", async (i) => {
            const t = remote.find((x) => x.name === text(i.name));
            if (!t) return err(`${connector.name} has no tool called "${text(i.name)}". Use find_tools to search them.`);
            const input = i.arguments && typeof i.arguments === "object" ? (i.arguments as Record<string, unknown>) : {};
            return { ...(await this.remoteCall(run, member, connector, client, t, input)), title: mcpToolName(connector.name, t.name) };
          });
          continue;
        }
        for (const t of remote) {
          const name = mcpToolName(connector.name, t.name);
          // Providers refuse tool names outside this pattern, and one bad name would fail every call.
          if (!TOOL_NAME.test(name) || tools.has(name)) continue;
          add({ name, description: cut(t.description || `${t.name} (${connector.name})`, 1024), schema: t.inputSchema }, "tool", (i) => this.remoteCall(run, member, connector, client, t, i));
        }
      } catch (e) {
        this.step(run, "note", `Connector "${connector.name}" ${e instanceof McpSignInError ? "needs a sign-in" : "is unavailable"}`, e instanceof McpError ? e.message : "It could not be reached.");
      }
    }
    return tools;
  }

  /** One call to a connector's tool. Unless the tool only reads, or the person said "always", it waits for their yes. */
  private async remoteCall(run: Run, member: Member, connector: Connector, client: McpSource, tool: McpTool, input: Record<string, unknown>): Promise<ToolOutcome> {
    if (!tool.readOnly && !this.host.mayRun(connector.id, tool.name)) {
      const details = Object.entries(input).map(([name, v]) => ({ name, value: cut(typeof v === "string" ? v : JSON.stringify(v), 8000) }));
      this.step(run, "note", `Waits for your yes: ${connector.name}, ${tool.name}`, JSON.stringify(input));
      const answer = await this.host.ask({ runId: run.id, agent: member.name, connectorId: connector.id, connector: connector.name, tool: tool.name, details });
      if (answer === "no") return err(SAID_NO);
      if (answer === "late") return err(NO_ANSWER);
    }
    const r = await client.callTool(tool.name, input);
    return r.isError ? err(r.text || "The tool reported an error.") : ok(r.text);
  }

  private async connect(connector: Connector): Promise<McpEntry> {
    if (isProgram(connector.url)) {
      const client = this.host.program(connector);
      return { client, tools: await client.listTools() };
    }
    if (!allowedUrl(connector.url)) throw new McpError("Its URL must start with https://.");
    const token = this.host.connectorToken(connector);
    // Google shows its tools to anyone and refuses only when one is used, so ask for the sign-in now.
    if (galleryItem(connector.url)?.connect === "google" && !(typeof token === "function" ? await token() : token)) throw new McpSignInError(null, false);
    const client = new McpClient(connector.url, token, this.host.fetch, this.host.appVersion);
    return { client, tools: await client.listTools() };
  }

  private async handOff(run: Run, member: Member, depth: number, tree: Tree, kind: "delegate" | "message", toRaw: unknown, taskRaw: unknown): Promise<ToolOutcome> {
    const to = text(toRaw), task = text(taskRaw);
    if (!to || !task) return err(`Both "to" and "${kind === "delegate" ? "task" : "message"}" are needed.`);
    if (depth >= MAX_DEPTH) return ok(TOO_DEEP);
    const { crew } = this.work(tree);
    const pool = reachable(member, crew, kind === "delegate" ? "hub" : "a2a");
    const target = findMember(pool, to);
    if (!target) {
      if (findMember([member], to)) return err("You cannot hand work to yourself.");
      return err(`No member called "${to}". You can reach: ${names(pool)}.`);
    }
    const title = `${kind === "delegate" ? "Delegated to" : "Message to"} ${target.name}`;
    if (target.kind === "human") {
      const card = newCard({ title: cut(task.split("\n")[0], 120), detail: task, status: "todo", assigneeId: target.id, createdBy: member.id, ...teamField(crew) });
      this.host.setTeam(addCard(this.host.team(), card));
      return ok(`Asked ${target.name}. They will answer on the board (card ${id8(card.id)}).`, title);
    }
    if (tree.children >= MAX_CHILD_RUNS) return ok(TOO_MANY_RUNS);
    tree.children++;
    const child = this.open(target.id, task, kind === "delegate" ? "delegate" : "message", run.id, { teamId: run.teamId });
    await this.execute(child, depth + 1, tree);
    return child.status === "succeeded" ? ok(child.output || "(no answer)", title) : err(`${target.name} could not finish: ${child.error}`, title);
  }

  /** The cards a task may see and change: its team's, or all of them when it is for the whole company. */
  private cards(tree: Tree): Card[] {
    const team = this.host.team(), { crew } = this.work(tree);
    return crew.id === EVERYONE ? team.cards : team.cards.filter((c) => c.teamId === crew.id);
  }

  private boardList(tree: Tree, input: Record<string, unknown>): ToolOutcome {
    const team = this.host.team();
    const status = text(input.status);
    if (status && !isStatus(status)) return err(`"${status}" is not a status. Use triage, todo, running, blocked, review or done.`);
    const cards = this.cards(tree).filter((c) => !status || c.status === status).map((c) => ({
      id: id8(c.id), title: c.title, status: c.status, assignee: memberName(team, c.assigneeId) || null, lastComment: c.comments.at(-1)?.text ?? null,
    }));
    return ok(JSON.stringify(cards));
  }

  private boardAdd(member: Member, tree: Tree, input: Record<string, unknown>): ToolOutcome {
    const title = text(input.title);
    if (!title) return err("A title is needed.");
    const team = this.host.team(), { crew, mode } = this.work(tree);
    let assigneeId: string | null = null;
    if (text(input.assignee)) {
      const who = findMember(crew.members.filter((m) => m.enabled), text(input.assignee));
      if (!who) return err(this.noMember(crew, text(input.assignee)));
      assigneeId = who.id;
    }
    const card = newCard({ title: cut(title, 200), detail: text(input.detail), status: assigneeId ? "todo" : "triage", assigneeId, createdBy: member.id, ...teamField(crew) });
    if (crew.id === EVERYONE && mode === "kanban" && team.mode !== "kanban") this.host.keepOnBoard?.(card.id);
    this.host.setTeam(addCard(team, card));
    return ok(id8(card.id));
  }

  private boardUpdate(member: Member, tree: Tree, input: Record<string, unknown>): ToolOutcome {
    let team = this.host.team();
    const card = findCard(this.cards(tree), text(input.card));
    if (!card) return err(`No card "${text(input.card)}". Use board_list to see the cards.`);
    const patch: Partial<Card> = {};
    const status = text(input.status);
    if (status) {
      if (status === "done") {
        if (team.reviewBeforeDone) return err(HUMAN_APPROVES);
      } else if (!["todo", "blocked", "review"].includes(status)) return err("Agents can set a card to todo, blocked or review.");
      patch.status = status as Card["status"];
      if (card.status === "running") patch.runningOn = "";
    }
    if (text(input.assignee)) {
      const { crew } = this.work(tree);
      const who = findMember(crew.members.filter((m) => m.enabled), text(input.assignee));
      if (!who) return err(this.noMember(crew, text(input.assignee)));
      patch.assigneeId = who.id;
    }
    const comment = text(input.comment);
    if (!comment && Object.keys(patch).length === 0) return err("Nothing to change: give a status, an assignee or a comment.");
    team = comment ? commentCard(team, card.id, member.id, cut(comment, 4000), patch) : patchCard(team, card.id, patch);
    this.host.setTeam(team);
    return ok(`Updated card ${id8(card.id)}.`);
  }

  private noMember(crew: Crew, who: string) {
    return `No member called "${who}". You can reach: ${names(crew.members.filter((m) => m.enabled))}.`;
  }

  /** Outgoing webhooks for a finished top-level run. A failed delivery is noted on the run and changes nothing else. */
  private async announce(run: Run): Promise<void> {
    const member = this.host.team().members.find((m) => m.id === run.memberId);
    if (!member) return;
    const event = run.status === "failed" ? "run.failed" : "run.succeeded";
    const hooks = member.webhooks.filter((w) => w.enabled && w.direction === "out" && w.events.includes(event));
    if (!hooks.length) return;
    const body = outgoingBody(run, member, this.host.now());
    await Promise.all(hooks.map(async (hook) => {
      const problem = await sendOutgoing(hook, body, this.host.webhookSecret(hook.id), this.host.fetch);
      this.step(run, "note", problem ? `Webhook "${hook.name}" was not delivered` : `Webhook "${hook.name}" sent`, problem ?? event);
    }));
  }
}
