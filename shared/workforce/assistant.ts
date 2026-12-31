// The AI assistant (spec section 38): a chat with one of the company's own agents, in a panel beside the pages.
// Pure: what the panel says, what a message sends, and what is kept on the device. No React and no Electron.
import { TURN_LIMIT, withEarlier, type Turn } from "./channels";
import type { Attached } from "./files";
import { loopAgents } from "./goalLoop";
import { coordinator } from "./team";
import { subscriptionOf } from "./subscriptions";
import { allCrews, type Crew } from "./teams";
import { modelChoices, type Member, type Mode, type Team } from "./types";

/** The panel's width, and the window width under which it lies over the pages. */
export const ASSISTANT_WIDTH = 380;
export const ASSISTANT_OVER = 1000;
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
}

/** The newest 50 turns. */
export const keepTurns = (turns: ChatTurn[]): ChatTurn[] => (turns.length > TURNS_KEPT ? turns.slice(-TURNS_KEPT) : turns);

/**
 * What a message sends to the agent: the message, then what was said before in the form a chat app's messages have
 * (section 28), at most 24 turns. An error was not said by anyone, so it is left out.
 */
export function assistantInput(text: string, turns: ChatTurn[]): string {
  return withEarlier(text.trim(), turns.filter((t) => !t.failed).slice(-TURN_LIMIT));
}

/** Left out when there are none. */
export const withFiles = (files: unknown): { files?: string[] } => {
  const names = Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : [];
  return names.length ? { files: names } : {};
};
/** What was attached since the last message: the names no earlier message has. */
export const newlyAttached = (attached: Attached[], turns: ChatTurn[]): string[] => attached.map((a) => a.name).filter((name) => !turns.some((t) => t.owner && t.files?.includes(name)));

/** What is stored on the device read back: anything that is not a turn is dropped. */
export function readTurns(raw: string | null | undefined): ChatTurn[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return keepTurns(list.flatMap((t): ChatTurn[] => (t && typeof t === "object" && typeof (t as ChatTurn).text === "string" && typeof (t as ChatTurn).owner === "boolean"
      ? [{ owner: (t as ChatTurn).owner, text: (t as ChatTurn).text, ...((t as ChatTurn).failed === true ? { failed: true as const } : {}), ...withFiles((t as ChatTurn).files) }] : [])));
  } catch {
    return [];
  }
}

/**
 * What Enter or Send does: `nothing` with an empty box and nothing attached, no agent or a run still going; `notice` when the AI data notice
 * was not accepted, which opens the notice and starts no run; else `send`.
 */
export function sendCheck(s: { text: string; files?: boolean; agent: boolean; busy: boolean; consent: boolean }): "nothing" | "notice" | "send" {
  if ((!s.text.trim() && !s.files) || !s.agent || s.busy) return "nothing";
  return s.consent ? "send" : "notice";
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
