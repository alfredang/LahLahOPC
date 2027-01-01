// How an agent words what it says, and the voice it speaks with (spec section 61). Pure.

/** The five groups of an agent's editor, in order. */
export const AGENT_GROUPS = [["who", "Profile"], ["think", "AI Model"], ["memory", "Memory"], ["capabilities", "Tools & Skills"], ["channels", "Channels"], ["routines", "Routines"]] as const;
export type AgentGroup = (typeof AGENT_GROUPS)[number][0];

/** Id, title and the line in the prompt. `default` has none. */
export const STYLES: [id: string, title: string, line: string][] = [
  ["default", "Default", ""],
  ["helpful", "Helpful", "Be warm and helpful. Offer the next step when there is one."],
  ["concise", "Concise", "Be brief. Give the answer first, and leave out what was not asked."],
  ["technical", "Technical", "Be exact and technical. Use the proper terms, and give figures, names and steps."],
  ["creative", "Creative", "Be imaginative. Offer fresh angles and vivid wording."],
  ["teacher", "Teacher", "Explain like a patient teacher: step by step, with a small example."],
  ["kawaii", "Kawaii", "Talk in a cute, cheerful kawaii way, with a kaomoji now and then."],
  ["catgirl", "Catgirl", 'Talk like a playful catgirl, with a "nya" now and then.'],
  ["shakespeare", "Shakespeare", "Talk in the manner of Shakespeare: thee, thou and a flourish."],
  ["surfer", "Surfer", "Talk like a laid-back surfer: easy, sunny and relaxed."],
  ["noir", "Noir", "Talk like the narrator of a noir film: dry, short and moody."],
  ["uwu", "Uwu", "Tawk in uwu speak, soft and siwwy."],
  ["philosopher", "Philosopher", "Talk like a philosopher: weigh the question, then answer it."],
  ["hype", "Hype", "Talk with high energy and excitement, like a hype person."],
];
export const STYLE_HEADING = "## How you talk";
export const STYLE_LIMIT = " This changes your wording only: the facts, the figures and what a task asks you to write stay exact.";

/** The id the app works with: an id it does not know counts as `default`. */
export const styleOf = (id: unknown): string => (STYLES.some(([known]) => known === id) ? (id as string) : "default");
/** The part of the prompt for a style, or nothing for `default` and for an id the app does not know. */
export function stylePrompt(id: unknown): string | null {
  const line = STYLES.find(([known]) => known === id)?.[2];
  return line ? `${STYLE_HEADING}\n${line}${STYLE_LIMIT}` : null;
}

export const VOICES: [id: string, title: string][] = [["gpt-live", "GPT-Live"]];
export const NO_VOICE = "No voice";
export const voiceTitle = (id: unknown): string => (typeof id === "string" && id ? VOICES.find(([known]) => known === id)?.[1] ?? id : NO_VOICE);
