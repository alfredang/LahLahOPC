// The AI assistant (spec section 38): a chat with one of the company's own agents, in a panel beside the pages.
// Pure: what the panel says, what a message sends, and what is kept on the device. No React and no Electron.
import { TURN_LIMIT, withEarlier, type Turn } from "./channels";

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
export interface ChatTurn extends Turn { failed?: true }

/** The newest 50 turns. */
export const keepTurns = (turns: ChatTurn[]): ChatTurn[] => (turns.length > TURNS_KEPT ? turns.slice(-TURNS_KEPT) : turns);

/**
 * What a message sends to the agent: the message, then what was said before in the form a chat app's messages have
 * (section 28), at most 24 turns. An error was not said by anyone, so it is left out.
 */
export function assistantInput(text: string, turns: ChatTurn[]): string {
  return withEarlier(text.trim(), turns.filter((t) => !t.failed).slice(-TURN_LIMIT));
}

/** What is stored on the device read back: anything that is not a turn is dropped. */
export function readTurns(raw: string | null | undefined): ChatTurn[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return keepTurns(list.flatMap((t): ChatTurn[] => (t && typeof t === "object" && typeof (t as ChatTurn).text === "string" && typeof (t as ChatTurn).owner === "boolean"
      ? [{ owner: (t as ChatTurn).owner, text: (t as ChatTurn).text, ...((t as ChatTurn).failed === true ? { failed: true as const } : {}) }] : [])));
  } catch {
    return [];
  }
}

/**
 * What Enter or Send does: `nothing` with an empty box, no agent or a run still going; `notice` when the AI data notice
 * was not accepted, which opens the notice and starts no run; else `send`.
 */
export function sendCheck(s: { text: string; agent: boolean; busy: boolean; consent: boolean }): "nothing" | "notice" | "send" {
  if (!s.text.trim() || !s.agent || s.busy) return "nothing";
  return s.consent ? "send" : "notice";
}

/** Ctrl+J, or ⌘J on a Mac, opens and closes the panel. */
export function isAssistantKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean {
  return e.key.toLowerCase() === "j" && !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
}
