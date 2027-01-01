// The AI assistant (spec section 38): a chat with one of the company's own agents, in a panel beside the pages.
// Pure: what the panel says, what a message sends, and what is kept on the device. No React and no Electron.
import { TURN_LIMIT, withEarlier, type Turn } from "./channels";
import type { Attached } from "./files";
import { loopAgents } from "./goalLoop";
import { coordinator } from "./team";
import { subscriptionOf } from "./subscriptions";
import { allCrews, type Crew } from "./teams";
import { chatSkillLine } from "./skillsShop";
import { isReview, modelChoices, type Member, type Mode, type Run, type Team, type TeamRecord } from "./types";

/** The panel's width until the CEO drags its left edge, and the window width under which it lies over the pages. */
export const ASSISTANT_WIDTH = 380;
export const ASSISTANT_OVER = 1000;
/** The narrowest panel, and what it always leaves of the pages: beside them, and when it lies over them. */
export const ASSISTANT_MIN = 280;
const SIDEBAR = 212, PAGES_MIN = 400, PAGES_SEEN = 44;

/** The panel's width on screen: the width the CEO chose, kept within what the window has room for. */
export function assistantWidth(wanted: number, windowWidth: number): number {
  const pages = windowWidth - SIDEBAR;
  const most = windowWidth < ASSISTANT_OVER ? windowWidth - PAGES_SEEN : Math.min(pages * 0.55, pages - PAGES_MIN);
  return Math.round(Math.min(Math.max(wanted, ASSISTANT_MIN), Math.max(most, ASSISTANT_MIN)));
}

/** The width kept on the device; anything that is not a width counts as none chosen. */
export function readWidth(saved: string | null): number {
  const width = Number(saved);
  return Number.isFinite(width) && width >= ASSISTANT_MIN ? width : ASSISTANT_WIDTH;
}
/** The turns of the present chat that are kept on the device. */
export const TURNS_KEPT = 50;

export const ASSISTANT_NAME = "AI assistant";
export const NO_AGENT = "Add an AI agent first (Workforce ▸ Agent).";
export const EMPTY_TITLE = "What should the team work on?";
export const emptyHint = (agent: string) => `Ask for advice on the business, or about your plan. ${agent} answers with its tools and can ask its team.`;

/** Nine starters in three groups. A click puts one in the box, without sending. */
export const STARTERS: readonly { group: string; items: readonly string[] }[] = [
  { group: "RUN THE COMPANY", items: ["Propose this quarter's strategy", "Research my market and competitors", "Plan a new product", "Draft replies to customer questions"] },
  { group: "MANAGE THE TEAM", items: ["Which AI agent should I add for marketing, and what should its role be?", "Suggest the roles a one person company needs, and who reports to whom", "Summarise what got done this week from my tasks"] },
  { group: "PLAN MY DAY", items: ["What needs me today?", "What is overdue, and what should I chase first?"] },
];

/** One line of the chat: the CEO's, or the agent's. `failed` marks a run that ended with an error: its text is the error. */
export interface ChatTurn extends Turn {
  failed?: true;
  /** The names of what was newly attached with a message, and of the files the agents saved for an answer (spec section 57). */
  files?: string[];
  /** Who answered, when more than one agent did (spec section 60): the name is the one it had then. */
  memberId?: string;
  name?: string;
  /** The answer of an agent that was handed a part. It is shown, and not sent again with the next message. */
  part?: true;
}

/** The newest 50 turns. */
export const keepTurns = (turns: ChatTurn[]): ChatTurn[] => (turns.length > TURNS_KEPT ? turns.slice(-TURNS_KEPT) : turns);

/**
 * What a message sends to the agent: the message, then what was said before in the form a chat app's messages have
 * (section 28), at most 24 turns. An error was not said by anyone, so it is left out.
 */
export function assistantInput(text: string, turns: ChatTurn[]): string {
  return withEarlier(text.trim(), turns.filter((t) => !t.failed && !t.part).slice(-TURN_LIMIT));
}

/** True when the typed line is a command the app carries out itself, without a model (spec section 71). Decided on the typed line alone. */
export const isChatCommand = (text: string): boolean => !!chatSkillLine(text.trim());

/** What Send hands over: a command goes alone, at any point of a chat; any other message goes with what was said before. */
export const chatMessage = (text: string, turns: ChatTurn[]): string => (isChatCommand(text) ? text.trim() : assistantInput(text, turns));

/** Left out when there are none. */
export const withFiles = (files: unknown): { files?: string[] } => {
  const names = Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : [];
  return names.length ? { files: names } : {};
};
/** What was attached since the last message: the names no earlier message has. */
export const newlyAttached = (attached: Attached[], turns: ChatTurn[]): string[] => attached.map((a) => a.name).filter((name) => !turns.some((t) => t.owner && t.files?.includes(name)));

const who = (t: ChatTurn): Pick<ChatTurn, "memberId" | "name" | "part"> => (typeof t.name === "string" && t.name && !t.owner
  ? { name: t.name, ...(typeof t.memberId === "string" ? { memberId: t.memberId } : {}), ...(t.part === true ? { part: true as const } : {}) } : {});

/** What is stored on the device read back: anything that is not a turn is dropped. */
export function readTurns(raw: string | null | undefined): ChatTurn[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return keepTurns(list.flatMap((t): ChatTurn[] => (t && typeof t === "object" && typeof (t as ChatTurn).text === "string" && typeof (t as ChatTurn).owner === "boolean"
      ? [{ owner: (t as ChatTurn).owner, text: (t as ChatTurn).text, ...((t as ChatTurn).failed === true ? { failed: true as const } : {}), ...withFiles((t as ChatTurn).files), ...who(t as ChatTurn) }] : [])));
  } catch {
    return [];
  }
}

/**
 * What Enter or Send does: `nothing` with an empty box and nothing attached, no agent or a run still going; `notice` when the AI data notice
 * was not accepted, which opens the notice and starts no run; else `send`. A command of section 71 calls no model, so it
 * is sent without the notice.
 */
export function sendCheck(s: { text: string; files?: boolean; agent: boolean; busy: boolean; consent: boolean }): "nothing" | "notice" | "send" {
  if ((!s.text.trim() && !s.files) || !s.agent || s.busy) return "nothing";
  return s.consent || isChatCommand(s.text) ? "send" : "notice";
}

/** Ctrl+J, or ⌘J on a Mac, opens and closes the panel. */
export function isAssistantKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean {
  return e.key.toLowerCase() === "j" && !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
}

// ---- The model menu of the chat box (spec section 44) ----

/** What the menu lists for the agent that answers. An empty id is the subscription app's own default. */
export function chatModels(m: Member): { id: string; label: string }[] {
  const sub = subscriptionOf(m.runner), current = m.model.model;
  const list = modelChoices(m.model.provider).map((c) => ({ id: c.id, label: c.label }));
  if (sub) list.unshift({ id: "", label: `${sub.app}'s default` });
  else if (!current) list.unshift({ id: "", label: "Choose a model" });
  if (current && !list.some((c) => c.id === current)) list.push({ id: current, label: current });
  return list;
}

/** The agent with this model, or null when nothing changes. The effort goes back to the model's default. */
export function pickModel(m: Member, model: string): Member | null {
  return model === m.model.model ? null : { ...m, model: { ...m.model, model, effort: "" } };
}

// ---- Who the chat is with: one agent, or a team (spec section 44) ----

/** A team is remembered, and sent to the host, as `team:<team id>`; Everyone's id is empty. */
export const TEAM_MARK = "team:";
export const teamTarget = (crewId: string) => `${TEAM_MARK}${crewId}`;
export const teamLabel = (crew: Crew) => `Team: ${crew.name}`;
export const teamEmptyHint = (crew: Crew) => `Ask the ${crew.name} team. ${crew.lead?.name ?? "Its lead"} answers and can hand parts to the team.`;
export const teamBoxHint = (crew: Crew) => `Ask the ${crew.name} team.`;
/** On Windows LahLah Voice is started with its own keys, so the microphone says which. */
export const SPEAK_WINDOWS = "Hold Alt+1 and speak with LahLah Voice, or press Windows + H for Windows voice typing. Your words are typed here.";
export const VOICE_PAGE = "https://alfredang.github.io/lahlahvoiceapp/";
/** Where dictation stands on a Mac. "missing": LahLah Voice is not installed. "noAnswer": it did not react to the press. */
export type VoiceState = "idle" | "starting" | "listening" | "working" | "noAnswer" | "missing";
/** What is said under the box while the microphone is in use; empty when there is nothing to say. */
export function voiceText(state: VoiceState): string {
  switch (state) {
    case "starting": return "Starting LahLah Voice…";
    case "listening": return "LahLah Voice is listening. Press the microphone again when you have finished.";
    case "working": return "LahLah Voice is writing what you said…";
    case "missing": return "LahLah Voice is not installed on this Mac. Install it, then press the microphone again.";
    case "noAnswer": return "LahLah Voice did not answer. Update it and check that it has the Microphone and Accessibility permissions, or hold Fn and speak.";
    default: return "";
  }
}

/** The panel's menu: the active agents, the coordinator first, then every team that has a lead. */
export function chatTargets(team: Team): { agents: Member[]; crews: Crew[] } {
  return { agents: loopAgents(team, coordinator(team)?.id), crews: allCrews(team).filter((c) => c.lead) };
}

export type ChatTarget = { kind: "agent"; id: string; member: Member } | { kind: "team"; id: string; crew: Crew; member: Member };

/** The remembered choice read back. One that is gone falls back to the first agent, the coordinator; null with no agent. */
export function readTarget(team: Team, raw: string | null | undefined): ChatTarget | null {
  const { agents, crews } = chatTargets(team), value = raw ?? "";
  if (value.startsWith(TEAM_MARK)) {
    const crew = crews.find((c) => c.id === value.slice(TEAM_MARK.length));
    if (crew?.lead) return { kind: "team", id: value, crew, member: crew.lead };
  }
  const member = agents.find((m) => m.id === value) ?? agents[0];
  return member ? { kind: "agent", id: member.id, member } : null;
}

/** A chat has no card, so a Kanban team is asked as hub and spoke. */
export const chatMode = (mode: Mode): Mode => (mode === "kanban" ? "hub" : mode);

// ---- A group chat (spec section 60) ----

export const GROUP_CHAT = "Group chat";
export const GROUP_NEW = "New group chat…";
export const GROUP_TWO = "Choose at least two agents.";
export const GROUP_NAME = "Give the group chat a name.";
/** "Group chat", then "Group chat 2": the first that no team has, without case. */
export function groupChatName(taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? GROUP_CHAT : `${GROUP_CHAT} ${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
/** The lead is the first one ticked until another is chosen; a lead that is unticked gives way to the next. */
export const groupLead = (ticked: string[], chosen: string): string => (ticked.includes(chosen) ? chosen : ticked[0] ?? "");
/** What stops Start chat; null when nothing does. */
export const groupChatCheck = (name: string, ticked: string[]): string | null => (!name.trim() ? GROUP_NAME : ticked.length < 2 ? GROUP_TWO : null);
/** The team a group chat is: those members, that lead, hub and spoke. */
export const groupChat = (id: string, name: string, ticked: string[], chosen: string): TeamRecord => ({ id, name: name.trim(), memberIds: ticked, leadId: groupLead(ticked, chosen), mode: "hub" });

/**
 * The group chat that is there already (spec section 71): a team of the CEO's own with that name, without case, the
 * same agents in any order and the same lead. Start chat opens it and makes no second team. Null when there is none:
 * a team of that name with other agents is refused as before.
 */
export function sameGroupChat(teams: TeamRecord[], name: string, ticked: string[], chosen: string): string | null {
  const want = name.trim().toLowerCase(), lead = groupLead(ticked, chosen), set = new Set(ticked);
  const found = teams.find((t) => t.name.trim().toLowerCase() === want && t.memberIds.length === set.size && t.memberIds.every((id) => set.has(id)) && (t.leadId ?? t.memberIds[0]) === lead);
  return found?.id ?? null;
}

/** The most of a hand-off answer that is shown before Show more. */
export const BUBBLE_MAX = 600;
export const bubbleText = (text: string, whole: boolean): { text: string; more: boolean } => (text.length > BUBBLE_MAX ? { text: whole ? text : `${text.slice(0, BUBBLE_MAX)}…`, more: true } : { text, more: false });

/** The runs under one run, at any depth, in the order they started; a run before the runs it started. Looking back is left out. */
export function runsUnder(runs: Run[], top: Run): Run[] {
  const by = new Map(runs.map((r) => [r.id, r]));
  const depth = (r: Run): number => {
    let at: Run | undefined = r;
    for (let n = 0; at && n <= 20; at = at.parentRunId ? by.get(at.parentRunId) : undefined, n++) if (at.id === top.id) return n;
    return -1;
  };
  return runs.map((run) => ({ run, depth: depth(run) })).filter((x) => x.depth > 0 && !isReview(x.run))
    .sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt) || a.depth - b.depth).map((x) => x.run);
}

/**
 * What the chat gains when a run ends: the answer of every agent that was handed a part and finished, then the answer
 * of the agent the CEO wrote to, with its name when someone else answered too. `name` gives an agent's name now.
 */
export function answerTurns(runs: Run[], top: Run, name: (memberId: string) => string): ChatTurn[] {
  const made = withFiles(top.saved);
  if (top.status !== "succeeded") return [{ owner: false, text: top.error || "The run failed.", failed: true, ...made }];
  const parts = runsUnder(runs, top).filter((r) => r.status === "succeeded" && r.output.trim() && name(r.memberId))
    .map((r): ChatTurn => ({ owner: false, text: r.output.trim(), memberId: r.memberId, name: name(r.memberId), part: true }));
  const lead = parts.length && name(top.memberId) ? { memberId: top.memberId, name: name(top.memberId) } : {};
  return [...parts, { owner: false, text: top.output.trim() || "(No answer.)", ...lead, ...made }];
}

/** The line under the chat while the answer is made: who works now, or the last step of the agent the CEO wrote to. */
export function workingLine(runs: Run[], top: Run | undefined, lead: string, name: (memberId: string) => string): string {
  const busy = top ? runsUnder(runs, top).filter((r) => r.status === "running" && name(r.memberId)).at(-1) : undefined;
  return busy ? `${name(busy.memberId)} is working…` : top?.steps.at(-1)?.title || `${lead} is thinking…`;
}
