// Agent onboarding (spec section 29): an agent reads the company before it works, and says so.
import { isOutside } from "./team";
import { instructionsOf, notesOf, ceoName, ceoOf } from "./team";
import { cut, type Member, type OntologyPage, type Run, type Team } from "./types";

export const ONBOARDING = "onboarding";
export const ONBOARDING_NOTE_MAX = 600;
/** Pages are given whole. Only when all of them together are longer than this, each is cut to an equal share. */
export const ONBOARDING_PAGES_MAX = 400_000;
export const CONFIRM_WORD = "CONFIRMED";

/** What a run started for a stopped agent fails with. */
export const stoppedAgent = (name: string) => `${name} is stopped. Set it to Active on the Agent page to give it work.`;
export const statusName = (m: Pick<Member, "enabled">) => (m.enabled ? "Active" : "Stopped");

export type OnboardingState = "none" | "running" | "confirmed" | "stale";
export const ONBOARDING_LABEL: Record<OnboardingState, string> = { none: "Not onboarded", running: "Onboarding…", confirmed: "Onboarded", stale: "Pages changed" };

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The four things an agent goes through, then its confirmation. The same boxes for every agent. */
export function onboardingSteps(team: Team): { title: string; points: string[] }[] {
  const pages = (team.ontology ?? []).map((p) => p.title);
  const ceo = ceoOf(team);
  const told = ceo ? instructionsOf(ceo).length + notesOf(ceo).length : 0;
  return [
    { title: "Company Profile", points: ["The name, mission, vision, revenue model and goals, and what the business does"] },
    { title: "Company Ontology", points: [pages.length ? `${many(pages.length, "page")}: ${pages.slice(0, 8).join(", ")}${pages.length > 8 ? "…" : ""}` : "No pages yet"] },
    { title: "What the CEO told all agents", points: [told === 0 ? "Nothing yet" : `${told} instruction${told === 1 ? "" : "s"} and note${told === 1 ? "" : "s"}`] },
    { title: "Role and team", points: ["Its role, what it answers for, its manager and its teams"] },
    { title: "Confirmation", points: [`The agent answers ${CONFIRM_WORD} and says what it will do because of what it read`, "It is then shown as Onboarded"] },
  ];
}

/** The task an agent is given. The company, the CEO's instructions and its role are already in its prompt. */
export function onboardingInput(team: Team): string {
  const parts = [[
    `This is your onboarding at ${team.company.name.trim() || "the company"}. Read all of it before you answer.`,
    "1. Read the company profile and the goals above.",
    "2. Read every page of the Company Ontology below.",
    `3. Read what ${ceoName(team)} told all agents, above.`,
    "4. Read your role, what you answer for, who you report to and your teams.",
    `Then answer with the word ${CONFIRM_WORD} alone on the first line, followed by at most five short points: what you will do, and what you will never do, because of what you read. If something you need for your role is missing, end with one line that starts with "Question:". Use no tools.`,
  ].join("\n")];
  return [...parts, ...pagesText(team.ontology ?? [])].join("\n\n");
}
/** The pages as they follow a task: the title and the whole text, or an equal share of it when all are too long together. */
export function pagesText(pages: OntologyPage[]): string[] {
  const long = pages.reduce((n, p) => n + p.text.length, 0) > ONBOARDING_PAGES_MAX, share = Math.floor(ONBOARDING_PAGES_MAX / Math.max(1, pages.length));
  return pages.map((page) => `## ${page.title}\n${long ? page.text.slice(0, share) : page.text}`);
}

/** What the agent said after the word, or null when its answer does not start with it. */
export function confirmation(answer: string): string | null {
  const lines = answer.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const first = lines[0];
  if (!first) return null;
  const bare = first.replace(/[^\p{L}]/gu, "").toUpperCase();
  if (!bare.startsWith(CONFIRM_WORD)) return null;
  const rest = lines.slice(1);
  // "CONFIRMED: I will…" on one line keeps what follows the word.
  const at = first.toUpperCase().indexOf(CONFIRM_WORD);
  if (bare !== CONFIRM_WORD && at >= 0) {
    const tail = first.slice(at + CONFIRM_WORD.length).replace(/^[ :.\-*]+/, "");
    if (tail) rest.unshift(tail);
  }
  return cut(rest.join("\n"), ONBOARDING_NOTE_MAX);
}

/** When the agent last went through the ontology: at its onboarding, or at a re-training (spec section 79). */
export function learnedAt(m: Pick<Member, "onboardedAt" | "trainedAt">): string | undefined {
  return !m.trainedAt || (m.onboardedAt && Date.parse(m.onboardedAt) > Date.parse(m.trainedAt)) ? m.onboardedAt : m.trainedAt;
}
/** Where an agent stands. A page of the ontology changed after it last learned makes it stale. */
export function onboardingState(member: Member, team: Team, running = false): OnboardingState {
  if (running) return "running";
  const at = learnedAt(member);
  if (!member.onboardedAt || !at) return "none";
  return (team.ontology ?? []).some((p) => p.updatedAt > at) ? "stale" : "confirmed";
}

export const isOnboarding = (run: { origin: string }) => run.origin === ONBOARDING;
/** The onboarding runs, newest first as the runs are. */
export const onboardingRuns = (runs: Run[]) => runs.filter((r) => isOnboarding(r) && !r.parentRunId);
/** `1 of 4 active agents onboarded`. */
export function onboardedLine(team: Team): string {
  const { confirmed, active } = onboardingCount(team);
  return active ? `${confirmed} of ${active} active ${active === 1 ? "agent" : "agents"} onboarded` : "No active agent yet";
}
/** The active agents, and how many of them are onboarded. */
export function onboardingCount(team: Team): { confirmed: number; active: number } {
  const active = team.members.filter((m) => m.kind === "agent" && m.enabled && !isOutside(m));
  return { confirmed: active.filter((m) => onboardingState(m, team) === "confirmed").length, active: active.length };
}
/** The member with its confirmation, as the file keeps it. */
export const confirmed = (member: Member, at: string, note: string): Member => ({ ...member, onboardedAt: at, onboardingNote: note, updatedAt: at });
