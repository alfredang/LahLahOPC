// The owner's chats with the agents on their phone. In Telegram every agent has a bot of its own; in every other
// service the chosen agents share one bot (spec section 28), and in WhatsApp one linked number. Only the owner is ever
// answered: whoever first sends the one-time code shown in the app; in WhatsApp, the owner of the linked number in
// their chat with themselves, or the numbers the owner allowed. Works while the app is open. No Electron import here, as in workforceHost.ts.
//
// A "chat" below is one conversation: the key of a Telegram bot, or the key of a shared bot, a slash and an agent's id.
import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ChannelInput, Result } from "../shared/bridge";
import { CHANNELS, CHANNEL_KINDS, SHARED, TURN_LIMIT, addressed, channelKey, isShared, lineParts, parts, phoneNumbers, readChannelKey, withEarlier, type ChannelKind, type ChannelLink, type ChannelStatus, type ChannelTokens, type Turn } from "../shared/workforce/channels";
import { phonesReport, readReport, type Telling } from "../shared/workforce/telling";
import type { Ask, Member, Run } from "../shared/workforce/types";
import { saysNothing } from "../shared/workforce/update";
import { sameSecret } from "../shared/workforce/webhooks";
import { Problem, chatApp, type Button, type ChatApp, type ChatDeps, type Incoming } from "./chatApps";
import { readJson, writeAtomic } from "./files";

const CODE_MS = 15 * 60_000;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A question longer than this cannot be allowed from the phone: nothing is allowed unseen. */
const QUESTION_MAX = 12_000;
/** The engine shortens a longer value of a question (engine.ts). */
const VALUE_MAX = 8000;
const RETRIES = [2, 8, 20, 30];
const done: Result = { ok: true, value: undefined };
const fail = (error: string): Result<never> => ({ ok: false, error });

export interface ChannelsDeps extends ChatDeps {
  links(): Record<string, ChannelLink>;
  saveLinks(links: Record<string, ChannelLink>): void;
  tokens(key: string): ChannelTokens | null;
  saveTokens(key: string, tokens: ChannelTokens | null): void;
  /** An agent of the team, on or off. */
  agent(id: string): Member | undefined;
  /** The agents of the team, in its order, and the id of its lead. For a shared bot. */
  agents?(): Member[];
  lead?(): string | undefined;
  /** What a scheduled job tells the CEO now (spec section 23). */
  telling?(jobId: string): Telling;
  run(memberId: string, input: string, kind: ChannelKind, signal: AbortSignal): { runId: string; done: Promise<Run> };
  answer(askId: string, yes: boolean): void;
  changed(): void;
  /** Where the last messages of each chat are kept. */
  dir: string;
}

const keyOf = (chat: string) => chat.split("/")[0];
/** The agent of a chat: the one after the slash, or the one in a Telegram bot's key. */
const agentOf = (chat: string) => chat.split("/")[1] ?? readChannelKey(chat)!.memberId;
const kindOf = (chat: string) => readChannelKey(keyOf(chat))!.kind;
/** WhatsApp: where the owner writes from. Their own number when they write to themselves, else the first number they allowed. */
const whatsAppOwner = (link: ChannelLink) => (link.ownChat !== false ? link.bot : link.numbers?.[0] ?? "");

export class Channels {
  readonly status: Record<string, ChannelStatus> = {};
  private listeners = new Map<string, { app: ChatApp; stop: AbortController }>();
  private misses = new Map<string, number>();
  private queues = new Map<string, string[]>();
  private busy = new Map<string, AbortController>();
  /** The chat a running task came from, by its run. */
  private tasks = new Map<string, string>();
  private questions = new Map<string, { key: string; fits: boolean; message?: string; /** A shared bot has no buttons: the owner answers with this code. */ code?: string }>();
  private outbox = new Map<string, Promise<unknown>>();
  /** WhatsApp: the owner has just pressed Connect, so a code to scan is wanted. */
  private linking = new Set<string>();
  private closed = false;

  constructor(private deps: ChannelsDeps) {}

  // ---- connecting ----

  /** Listens to every bot that is set up, and to none that is gone. */
  sync() {
    if (this.closed) return;
    const links = this.deps.links();
    for (const key of [...this.listeners.keys()]) if (!links[key]) this.forget(key);
    for (const key of Object.keys(links)) if (!this.listeners.has(key)) this.listen(key);
  }

  /** After the computer slept, a line can look open and be dead. */
  wake() {
    for (const key of [...this.listeners.keys()]) this.hangUp(key);
    this.sync();
  }

  close() {
    this.closed = true;
    for (const key of [...this.listeners.keys()]) this.hangUp(key);
  }

  async connect({ kind, memberId }: ChannelInput, given: ChannelTokens): Promise<Result> {
    if (!CHANNEL_KINDS.includes(kind)) return fail("Choose a chat app first.");
    const info = CHANNELS[kind], key = channelKey(kind, memberId), shared = isShared(kind);
    if (!readChannelKey(key) || (!shared && !this.deps.agent(memberId))) return fail("Choose an agent first.");
    const tokens: ChannelTokens = Object.fromEntries(info.tokens.map((t) => [t.key, String(given?.[t.key] ?? "").trim()]));
    const missing = info.tokens.find((t) => !tokens[t.key]);
    const ask = missing ?? info.tokens[0];
    if (missing || Object.values(tokens).some((t) => t.length > 1000)) return fail(`${ask.open ? "Give" : "Paste"} the ${ask.label.replace(/^The /, "").toLowerCase()} first.`);
    for (const other of Object.keys(this.deps.links())) {
      const at = readChannelKey(other)!;
      if (other !== key && at.kind === kind && this.deps.tokens(other)?.token === tokens.token) return fail(`${this.deps.agent(at.memberId)?.name ?? "Another agent"} already uses this bot. Each agent needs its own.`);
    }
    const before = this.deps.links()[key];
    // Only one program may listen to a bot, and that includes this one.
    this.hangUp(key);
    try {
      const bot = await chatApp(kind, tokens, this.deps).check();
      if (info.tokens.length) this.deps.saveTokens(key, tokens);
      // WhatsApp has no token and no code: the owner writes to themselves, or from a number they give here.
      const other = phoneNumbers([given?.number]), numbers = kind === "whatsapp" ? { ownChat: !other.length, numbers: other.length ? [...new Set([...other, ...(before?.numbers ?? [])])] : before?.numbers ?? [] } : {};
      // A new token of the same bot keeps the owner's chat.
      // A shared bot starts with every agent that is switched on, and keeps the choice when it is connected again.
      const agents = shared ? { agents: before?.agents ?? (this.deps.agents?.() ?? []).filter((m) => m.enabled).map((m) => m.id) } : {};
      this.deps.saveLinks({ ...this.deps.links(), [key]: before?.botId === bot.botId ? { ...before, ...(kind === "whatsapp" ? {} : bot), ...numbers } : { ...bot, chat: "", user: "", name: "", offset: 0, sendsScheduled: !shared, ...agents, ...numbers } });
      if (before && before.botId !== bot.botId) this.clear(key);
      delete this.status[key];
      if (kind === "whatsapp") {
        this.linking.add(key);
        this.owner(key);
      } else if (!this.deps.links()[key].user) this.newCode(key);
      return done;
    } catch (e) {
      return fail(e instanceof Problem ? e.message : `No connection to ${info.label}. Check your internet connection and try again.`);
    } finally {
      this.sync();
    }
  }

  newCode(key: string): Result {
    if (!this.deps.links()[key] || readChannelKey(key)!.kind === "whatsapp") return fail("Connect the bot first.");
    this.misses.delete(key);
    this.set(key, { code: Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(""), until: Date.now() + CODE_MS });
    return done;
  }

  disconnect(key: string): Result {
    // WhatsApp: this computer is taken off the account's linked devices, and its sign-in is removed here.
    if (this.deps.links()[key] && readChannelKey(key)?.kind === "whatsapp") void (this.listeners.get(key)?.app ?? chatApp("whatsapp", {}, this.deps)).signOut?.().catch(() => {});
    const { [key]: _, ...links } = this.deps.links();
    this.deps.saveLinks(links);
    this.deps.saveTokens(key, null);
    this.sync();
    return done;
  }

  setScheduled(key: string, on: boolean): Result {
    if (!this.deps.links()[key]) return fail("Connect the bot first.");
    this.patch(key, { sendsScheduled: on });
    return done;
  }

  /** Who can be reached through a shared bot. */
  setAgents(key: string, ids: string[]): Result {
    if (!this.deps.links()[key] || !isShared(readChannelKey(key)!.kind)) return fail("Connect the bot first.");
    const wanted = [...new Set(ids)].filter((id) => this.deps.agent(id));
    for (const chat of this.chatsOf(key)) if (!wanted.includes(agentOf(chat))) this.stopTask(chat);
    this.patch(key, { agents: wanted });
    return done;
  }

  /** WhatsApp: where the owner writes from. */
  setWhatsApp(key: string, change: { ownChat?: boolean; numbers?: string[] }): Result {
    const link = this.deps.links()[key];
    if (!link || readChannelKey(key)!.kind !== "whatsapp") return fail("Connect WhatsApp first.");
    this.patch(key, { ...(typeof change.ownChat === "boolean" ? { ownChat: change.ownChat } : {}), ...(Array.isArray(change.numbers) ? { numbers: phoneNumbers(change.numbers).slice(0, 10) } : {}) });
    this.owner(key);
    return done;
  }

  /** WhatsApp: who the link answers, kept on the link and told to the process that holds it. */
  private owner(key: string) {
    const link = this.deps.links()[key];
    if (!link) return;
    const user = whatsAppOwner(link);
    if (link.user !== user) this.patch(key, { user, chat: user });
    this.listeners.get(key)?.app.allow?.(link.ownChat !== false, link.ownChat !== false ? [] : link.numbers ?? []);
  }

  /** The chats of a bot that have something going on. */
  private chatsOf(key: string): string[] {
    return [...new Set([...this.busy.keys(), ...this.queues.keys(), ...[...this.questions.values()].map((q) => q.key)])].filter((chat) => keyOf(chat) === key);
  }

  private patch(key: string, patch: Partial<ChannelLink>) {
    const links = this.deps.links();
    if (links[key]) this.deps.saveLinks({ ...links, [key]: { ...links[key], ...patch } });
  }

  private set(key: string, patch: Partial<ChannelStatus>) {
    this.status[key] = { ...(this.status[key] ?? { state: "connecting" }), ...patch };
    this.deps.changed();
  }

  private hangUp(key: string) {
    this.listeners.get(key)?.stop.abort();
    this.listeners.delete(key);
  }

  /** The bot was taken away, or its agent is gone. */
  private forget(key: string) {
    this.hangUp(key);
    for (const chat of [key, ...this.chatsOf(key)]) this.stopTask(chat);
    this.clearAll(key);
    delete this.status[key];
    this.deps.changed();
  }

  private listen(key: string) {
    const { kind } = readChannelKey(key)!, label = CHANNELS[kind].label;
    const tokens = this.deps.tokens(key);
    const stop = new AbortController(), { signal } = stop;
    const app = chatApp(kind, tokens ?? { token: "" }, this.deps);
    this.listeners.set(key, { app, stop });
    if (!tokens && CHANNELS[kind].tokens.length) return this.set(key, { state: "failed", problem: "The token is not on this computer any more. Connect the bot again." });
    this.set(key, { state: "connecting", problem: undefined, qr: undefined, note: undefined });
    if (kind === "whatsapp") {
      this.owner(key);
      // Without a sign-in the link needs a code, and a code is shown only when the owner asks for one.
      if (!this.linking.delete(key) && !app.signedIn?.()) return this.set(key, { state: "failed", problem: "WhatsApp is not linked on this computer. Connect again to scan the code." });
    }
    void (async () => {
      let wait = 1;
      while (!signal.aborted) {
        const since = Date.now();
        try {
          await app.listen({
            signal, offset: this.deps.links()[key]?.offset ?? 0,
            up: () => {
              if (!signal.aborted && (this.status[key]?.state !== "on" || this.status[key]?.qr || this.status[key]?.note)) this.set(key, { state: "on", problem: undefined, qr: undefined, note: undefined });
            },
            note: (patch) => {
              if (!signal.aborted) this.set(key, patch);
            },
            linked: (number) => {
              if (signal.aborted) return;
              // Another number than before is another account: its conversations start anew.
              const before = this.deps.links()[key]?.bot;
              if (before && before !== number) this.clearAll(key);
              this.patch(key, { bot: number });
              this.owner(key);
            },
            seen: (offset) => this.patch(key, { offset }),
            take: (m) => {
              if (!signal.aborted) this.take(key, m);
            },
          });
          wait = 1;
        } catch (e) {
          if (signal.aborted) return;
          const more = e instanceof Problem ? e.more : {};
          if (Date.now() - since > 60_000) wait = 1;
          // A line that drops now and then is nothing to tell.
          if (e instanceof Problem || wait > 2) this.set(key, { state: "failed", qr: undefined, note: undefined, problem: e instanceof Problem ? e.message : `No connection to ${label}. Trying again.` });
          if (more.fatal) return;
          wait = Math.min(wait * 2, 60);
          await this.sleep(more.wait ?? wait, signal);
        }
      }
    })();
  }

  private sleep(seconds: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", end);
        resolve();
      };
      const timer = setTimeout(end, seconds * (this.deps.second ?? 1000));
      signal?.addEventListener("abort", end);
    });
  }

  // ---- messages ----

  private take(key: string, m: Incoming) {
    const link = this.deps.links()[key], { kind, memberId } = readChannelKey(key)!;
    if (!link || !m.chat || !m.user) return;
    if (isShared(kind)) return this.takeShared(key, m);
    const owner = link.user !== "" && m.user === link.user && m.chat === link.chat;
    const said = m.text.trim(), { code, until = 0 } = this.status[key] ?? {};
    if (code && until > Date.now() && m.button === undefined) {
      const given = said.replace(/^\/start\s*/i, "").toUpperCase();
      if (sameSecret(given, code)) {
        if (m.user !== link.user) {
          this.stopTask(key);
          this.clear(key);
        }
        this.patch(key, { chat: m.chat, user: m.user, name: m.name });
        this.set(key, { code: undefined, until: undefined });
        const agent = this.deps.agent(memberId);
        this.say(key, `Connected. I am ${agent?.name ?? "your agent"}${agent?.role ? `, ${agent.role}` : ""}. Send me a task.\n\n${this.help(kind)}`);
        return;
      }
      if (!owner && /^[A-Z0-9]{6,12}$/.test(given)) {
        const misses = (this.misses.get(key) ?? 0) + 1;
        this.misses.set(key, misses);
        if (misses >= 5) this.set(key, { code: undefined, until: undefined });
      }
    }
    // Everyone else gets no answer at all.
    if (!owner) return;
    if (m.button !== undefined) {
      const [word, id] = m.button.split(" "), question = this.questions.get(id);
      if (question?.key !== key || (word === "yes" && !question.fits)) this.say(key, "This was already answered.");
      else this.deps.answer(id, word === "yes");
      return;
    }
    if (!said) {
      if (m.other) this.say(key, "I can only read text here.");
      return;
    }
    // Slack and Discord keep a message that starts with / for themselves, so the bare word counts there.
    const command = /^(\/?)(new|stop|help|start)$/i.exec(said);
    if (command && (command[1] || (kind !== "telegram" && command[2].toLowerCase() !== "start"))) return this.command(key, command[2].toLowerCase());
    if (!this.deps.agent(memberId)?.enabled) return this.say(key, "This agent is switched off in LahLah OPC.");
    this.queues.set(key, [...(this.queues.get(key) ?? []), said]);
    void this.work(key);
  }

  /** A message to a shared bot (spec section 28): the code, a yes or no to a question, a word for the bot, or a task for one of its agents. */
  private takeShared(key: string, m: Incoming) {
    const link = this.deps.links()[key], { kind } = readChannelKey(key)!, label = CHANNELS[kind].label;
    const said = m.text.trim(), { code, until = 0 } = this.status[key] ?? {};
    if (kind === "whatsapp") {
      // No code here: the owner is whoever holds the linked number, or a number the owner allowed. The process that
      // holds the link lets nobody else through; this is the same check again.
      if (!(link.ownChat !== false ? m.self === true && m.user === link.bot : m.self !== true && (link.numbers ?? []).includes(m.user))) return;
      if (link.user !== m.user) this.patch(key, { user: m.user });
    } else if (code && until > Date.now() && (m.user !== link.user || said.length === code.length)) {
      if (sameSecret(said.toUpperCase(), code)) {
        if (m.user !== link.user) {
          for (const chat of this.chatsOf(key)) this.stopTask(chat);
          this.clearAll(key);
        }
        this.patch(key, { chat: m.chat, user: m.user, name: m.name });
        this.set(key, { code: undefined, until: undefined });
        const first = this.reachable(key)[0]?.name;
        this.say(key, `Connected. Start a message with a name to choose the agent${first ? `, such as “${first}, what is on today?”` : ""}. Without a name, the last one answers.\n\n/help lists the agents, /new starts a new conversation, /stop stops the task.`);
        return;
      }
      if (m.user !== link.user) {
        const misses = (this.misses.get(key) ?? 0) + 1;
        this.misses.set(key, misses);
        if (misses >= 5) this.set(key, { code: undefined, until: undefined });
      }
    }
    if (kind !== "whatsapp" && (link.user === "" || m.user !== link.user)) return;
    if (link.chat !== m.chat) this.patch(key, { chat: m.chat });
    const words = said.split(/\s+/);
    if (words.length === 2 && /^(yes|no)$/i.test(words[0]) && /^\d{4}$/.test(words[1])) {
      const yes = words[0].toLowerCase() === "yes", found = [...this.questions].find(([, q]) => keyOf(q.key) === key && q.code === words[1]);
      if (!found || (yes && !found[1].fits)) this.say(key, "That question was already answered.");
      else this.deps.answer(found[0], yes);
      return;
    }
    const members = this.reachable(key);
    if (!members.length) return this.say(key, `No agent is chosen for ${label}. Choose who can be reached on the Channels page.`);
    if (!said) return this.say(key, "I can only read text here.");
    if (["/help", "/agents", "/start"].includes(said.toLowerCase())) {
      return this.say(key, `Start with a name to choose the agent, such as “${members[0].name}, what is on today?”. Without a name, the last one answers.\n\nHere: ${members.map((a) => a.name).join(", ")}.\n\n/new starts a new conversation, /stop stops the task.`);
    }
    const called = addressed(said, members), lead = this.deps.lead?.();
    const agent = called?.member ?? members.find((a) => a.id === link.last) ?? members.find((a) => a.id === lead) ?? members[0];
    if (link.last !== agent.id) this.patch(key, { last: agent.id });
    const chat = `${key}/${agent.id}`, text = called ? called.text : said;
    if (!text) return this.say(chat, "I am here. What can I do?");
    const word = text.toLowerCase();
    if (word === "/new" || word === "/stop") return this.command(chat, word.slice(1));
    if (word === "/help" || word === "/start") return this.say(chat, "Send me a task, and I answer here while LahLah OPC is open on your computer. I ask you before I send, change or delete something.\n\n/new starts a new conversation, /stop stops the task.");
    this.queues.set(chat, [...(this.queues.get(chat) ?? []), text]);
    void this.work(chat);
  }

  /** The agents the owner can reach through a shared bot now: chosen, still on the team, and switched on. */
  private reachable(key: string): Member[] {
    const chosen = this.deps.links()[key]?.agents ?? [];
    return (this.deps.agents?.() ?? chosen.map((id) => this.deps.agent(id)).filter((a): a is Member => !!a)).filter((a) => chosen.includes(a.id) && a.enabled);
  }

  private help(kind: ChannelKind) {
    const slash = kind === "telegram" ? "/" : "";
    return `${slash}new starts a new conversation, ${slash}stop stops the task, ${slash}help shows this.`;
  }

  private command(key: string, word: string) {
    if (word === "new") {
      this.stopTask(key);
      this.clear(key);
      this.say(key, "New conversation. What I saved to memory stays.");
    } else if (word === "stop") this.say(key, this.stopTask(key) ? "Stopped." : "Nothing is running.");
    else this.say(key, `Send me a task, and I answer here while LahLah OPC is open on your computer. I ask you before I send, change or delete something.\n\n${this.help(kindOf(key))}`);
  }

  private stopTask(key: string): boolean {
    const stop = this.busy.get(key);
    this.queues.delete(key);
    this.busy.delete(key);
    stop?.abort();
    for (const [id, q] of [...this.questions]) {
      if (q.key !== key) continue;
      this.closeQuestion(id);
      this.deps.answer(id, false);
    }
    return stop !== undefined;
  }

  /** One task at a time in a chat. Messages that arrive close together are one task. */
  private async work(key: string) {
    if (this.busy.has(key)) return;
    const stop = new AbortController(), { signal } = stop, kind = kindOf(key), memberId = agentOf(key);
    this.busy.set(key, stop);
    await this.sleep(1.5, signal);
    while (!signal.aborted) {
      const text = this.queues.get(key)?.join("\n\n");
      this.queues.delete(key);
      if (!text) break;
      const typing = () => void this.listeners.get(keyOf(key))?.app.typing?.(this.deps.links()[keyOf(key)]?.chat ?? "").catch(() => {});
      typing();
      const timer = setInterval(typing, 4000);
      const { runId, done } = this.deps.run(memberId, withEarlier(text, this.turns(key)), kind, signal);
      this.tasks.set(runId, key);
      const run = await done;
      this.tasks.delete(runId);
      clearInterval(timer);
      if (signal.aborted) return;
      const answer = run.status === "succeeded" ? run.output.trim() || "(no answer)" : `I could not finish this. ${run.error}`;
      this.keep(key, [{ owner: true, text }, { owner: false, text: answer }]);
      this.say(key, answer);
    }
    if (this.busy.get(key) === stop) this.busy.delete(key);
  }

  /** The result of a scheduled job goes to the chats of its agent. */
  finished(run: Run) {
    if (run.origin !== "schedule") return;
    const ok = run.status === "succeeded";
    if (ok && !phonesReport(this.deps.telling?.(run.job ?? "") ?? "everything")) return;
    // The lines for CEO Update are not part of the report, and nothing new is not a message.
    const text = ok ? readReport(run.output, run.startedAt).text : `My scheduled task did not finish. ${run.error}`;
    if (ok && saysNothing(text)) return;
    for (const [key, link] of Object.entries(this.deps.links())) {
      const { kind, memberId } = readChannelKey(key)!, shared = isShared(kind);
      if (!(shared ? link.agents?.includes(run.memberId) : memberId === run.memberId) || !link.sendsScheduled || !link.user) continue;
      const chat = shared ? `${key}/${run.memberId}` : key;
      this.keep(chat, [{ owner: false, text }]);
      this.say(chat, text);
    }
  }

  // ---- sending ----

  private say(key: string, text: string) {
    void this.send(key, text).catch(() => {});
  }

  /** Sends in as many messages as it takes, in order, and tries again for a minute when the network is away. Returns the id of the last one. */
  private send(to: string, words: string, buttons?: Button[]): Promise<string> {
    const key = keyOf(to), kind = kindOf(to);
    const { chat } = this.deps.links()[key] ?? { chat: "" }, app = this.listeners.get(key)?.app;
    // What an agent says through a shared bot starts with its name in bold on its own line. Signal shows no Markdown.
    const name = to === key ? "" : this.deps.agent(agentOf(to))?.name ?? "Agent";
    const text = name ? `${kind === "signal" ? name : `**${name}**`}\n${words}` : words;
    const job = (this.outbox.get(key) ?? Promise.resolve()).then(async () => {
      let last = "";
      if (!app || !chat) return last;
      const all = isShared(kind) ? lineParts(text, app.limit) : parts(text, app.limit);
      for (const [i, part] of all.entries()) {
        for (let n = 0; ; n++) {
          try {
            last = await app.send(chat, part, i === all.length - 1 ? buttons : undefined);
            break;
          } catch (e) {
            const wait = e instanceof Problem ? e.more.wait : RETRIES[n];
            if (wait === undefined || n >= RETRIES.length) throw e;
            await this.sleep(wait);
          }
        }
      }
      return last;
    });
    this.outbox.set(key, job.catch(() => {}));
    return job;
  }

  // ---- questions ----

  /** Puts a question in the chat its task came from, with everything the call would pass on. `topRun` is the task's own run. */
  ask(ask: Ask, topRun: string) {
    const key = this.tasks.get(topRun);
    if (!key) return;
    const shared = isShared(kindOf(key)), code = shared ? String(randomInt(10_000)).padStart(4, "0") : undefined;
    let text = `**${ask.agent} wants to use ${ask.connector}**\n${ask.tool} may send, change or delete something.\n\n${ask.details.map((d) => `**${d.name}**\n${d.value}`).join("\n\n")}`;
    const fits = text.length <= QUESTION_MAX && ask.details.every((d) => d.value.length < VALUE_MAX);
    if (!fits) text = `${text.slice(0, 6000)}\n\n… This is too long to show in full here. To allow it, answer on your computer.`;
    this.questions.set(ask.id, { key, fits, ...(code ? { code } : {}) });
    // A shared bot is text only: the owner answers with a word and the code.
    if (code) return void this.say(key, `${text}\n\n${fits ? `Reply *YES ${code}* to allow it once, or *NO ${code}*.` : `Reply *NO ${code}* to refuse it.`}`);
    const buttons = [...(fits ? [{ label: "Allow once", data: `yes ${ask.id}` }] : []), { label: "Don't allow", data: `no ${ask.id}` }];
    this.send(key, text, buttons).then((message) => {
      const q = this.questions.get(ask.id);
      if (q) q.message = message;
      else this.takeButtons(key, message);
    }, () => {});
  }

  /** It was answered, here or on the computer, or 10 minutes are over. */
  answered(id: string, answer: "yes" | "no" | "late") {
    const key = this.closeQuestion(id);
    if (key) this.say(key, answer === "yes" ? "Allowed." : answer === "no" ? "Not allowed. Nothing was done." : "No answer in 10 minutes. Nothing was done.");
  }

  private closeQuestion(id: string): string | undefined {
    const q = this.questions.get(id);
    this.questions.delete(id);
    if (q?.message) this.takeButtons(q.key, q.message);
    return q?.key;
  }

  private takeButtons(to: string, message: string) {
    const key = keyOf(to), chat = this.deps.links()[key]?.chat;
    if (chat && message) void this.listeners.get(key)?.app.settle(chat, message).catch(() => {});
  }

  // ---- the last messages of a chat, so that it goes on after a restart ----

  private file = (chat: string) => path.join(this.deps.dir, `${chat.replace(/[:/]/g, "-")}.json`);

  private turns(key: string): Turn[] {
    const all = readJson(this.file(key)).value;
    return Array.isArray(all) ? all.filter((t) => t && typeof t.text === "string").map((t) => ({ owner: t.owner === true, text: t.text })) : [];
  }

  private keep(key: string, turns: Turn[]) {
    try {
      fs.mkdirSync(this.deps.dir, { recursive: true, mode: 0o700 });
      writeAtomic(this.file(key), JSON.stringify([...this.turns(key), ...turns].slice(-TURN_LIMIT), null, 1));
      fs.chmodSync(this.file(key), 0o600);
    } catch {
      // The chat goes on without it.
    }
  }

  private clear(key: string) {
    fs.rmSync(this.file(key), { force: true });
  }

  /** Forgets every conversation of a bot: its own, and for a shared bot that of each agent. */
  private clearAll(key: string) {
    this.clear(key);
    const start = `${key.replace(":", "-")}-`;
    try {
      for (const name of fs.readdirSync(this.deps.dir)) if (readChannelKey(key)!.memberId === SHARED && name.startsWith(start) && name.endsWith(".json")) fs.rmSync(path.join(this.deps.dir, name), { force: true });
    } catch {
      // No chat was kept yet.
    }
  }
}
