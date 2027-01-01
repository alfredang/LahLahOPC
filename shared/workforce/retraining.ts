// Ontology re-training (spec section 79): every month every agent goes through the Company Ontology again, and one that
// missed it is flagged. The rules are here, without views: when a session is, who is owed one, where an agent stands, and the task.
import { CONFIRM_WORD, learnedAt, pagesText } from "./onboarding";
import { clockDay, clockOf, instant, localZone } from "./schedule";
import { ceoName, isOutside } from "./team";
import type { Member, OntologyPage, Run, Team } from "./types";

export const RETRAINING = "retraining", RETRAINING_NAME = "Ontology re-training";
/** A session is at this hour of its day. */
export const SESSION_HOUR = 9;
/** After a session: an agent is flagged, or tried again, after a day; one that never learned is asked for three days. */
const DAY = 86_400_000, NEW_AGENT_MS = 3 * DAY, TRIES = 3;

/** The workflow's settings in the team file. `since` is the time from which sessions count; until it is there, none has taken place. */
export interface OntologyTraining { on: boolean; day: number; since?: string }
/** 1 to 28, so that every month has the day. */
export const trainingDay = (day: unknown): number => (typeof day === "number" && Number.isFinite(day) ? Math.min(Math.max(Math.trunc(day), 1), 28) : 1);
/** The settings as the file has them; undefined when it has none. A part that is missing is on, day 1, no `since`. */
export function readTraining(raw: unknown): OntologyTraining | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  return { on: o.on !== false, day: trainingDay(o.day), ...(typeof o.since === "string" && Number.isFinite(Date.parse(o.since)) ? { since: o.since } : {}) };
}
export const trainingOf = (team: Pick<Team, "ontologyTraining">): OntologyTraining => readTraining(team.ontologyTraining) ?? { on: true, day: 1 };
/** The settings after the CEO changed them. Turned on, or on another day, the sessions count from now. */
export function changedTraining(old: OntologyTraining, patch: { on?: boolean; day?: number }, now: string): OntologyTraining {
  const on = patch.on ?? old.on, day = patch.day === undefined ? old.day : trainingDay(patch.day);
  return { ...old, on, day, ...((on && !old.on) || day !== old.day ? { since: now } : {}) };
}

// ---- The sessions ----

/** The session of the month that is `plus` months from now. */
function session(day: number, now: Date, plus: number, zone: string): Date {
  const w = clockOf(now.getTime(), zone), month = new Date(Date.UTC(w.y, w.mo - 1 + plus, 1)), at = { y: month.getUTCFullYear(), mo: month.getUTCMonth() + 1, d: day, h: SESSION_HOUR, mi: 0 };
  return new Date(instant(at, zone) ?? Date.UTC(at.y, at.mo - 1, at.d, at.h));
}
/** The latest session that is not after now and not before `since`; null when there is none or the workflow is off. */
export function lastSession(t: OntologyTraining, now: Date, zone = localZone()): Date | null {
  if (!t.on || !t.since) return null;
  const at = [0, -1].map((plus) => session(t.day, now, plus, zone)).find((s) => s <= now);
  return at && at.getTime() >= Date.parse(t.since) ? at : null;
}
export const nextSession = (t: OntologyTraining, now: Date, zone = localZone()): Date => [0, 1].map((plus) => session(t.day, now, plus, zone)).find((s) => s > now)!;

// ---- Where an agent stands ----

export const isRetraining = (run: { origin: string }) => run.origin === RETRAINING;
/** The re-training runs, newest first as the runs are. */
export const retrainingRuns = (runs: Run[]) => runs.filter((r) => isRetraining(r) && !r.parentRunId);
export const beingRetrained = (runs: Run[], memberId: string) => runs.some((r) => isRetraining(r) && r.memberId === memberId && r.status === "running");
/** The agents that take part: every one that is not on another A2A server. */
export const trainees = (team: Team) => team.members.filter((m) => m.kind === "agent" && !isOutside(m));

export type RetrainingState = "none" | "running" | "missed" | "due" | "trained";
export const RETRAINING_LABEL: Record<Exclude<RetrainingState, "none">, string> = { running: "Re-training…", missed: "Re-training missed", due: "Re-training due", trained: "Re-trained" };
/** A stopped agent stands as an active one does. One that never learned is not flagged: its page says Not onboarded. */
export function retrainingState(member: Member, team: Team, runs: Run[], now: Date, zone = localZone()): RetrainingState {
  if (member.kind !== "agent" || isOutside(member)) return "none";
  if (beingRetrained(runs, member.id)) return "running";
  const last = lastSession(trainingOf(team), now, zone), learned = learnedAt(member);
  if (!last || !learned) return "none";
  if (Date.parse(learned) >= last.getTime()) return "trained";
  return now.getTime() - last.getTime() >= DAY ? "missed" : "due";
}

/** The agent the timer starts now: the first that is owed it, and none while one is at it. */
export function owedRetraining(team: Team, runs: Run[], now: Date, zone = localZone()): Member | null {
  const last = lastSession(trainingOf(team), now, zone), all = retrainingRuns(runs);
  if (!last || all.some((r) => r.status === "running")) return null;
  return trainees(team).find((m) => {
    if (!m.enabled) return false;
    const learned = learnedAt(m);
    if (learned ? Date.parse(learned) >= last.getTime() : now.getTime() - last.getTime() >= NEW_AGENT_MS) return false;
    const tries = all.filter((r) => r.memberId === m.id).map((r) => Date.parse(r.startedAt));
    return tries.filter((t) => t >= last.getTime()).length < TRIES && !tries.some((t) => t > now.getTime() - DAY);
  }) ?? null;
}

// ---- Words ----

/** `1 February 2027`, on this computer's clock. */
export const longDay = (at: string | Date, zone = localZone()) => new Date(at).toLocaleDateString("en-GB", { timeZone: zone, day: "numeric", month: "long", year: "numeric" });
/** The line of the workflow's row. */
export function retrainingLine(team: Team, runs: Run[], now: Date, zone = localZone()): string {
  const all = trainees(team), active = all.filter((m) => m.enabled), t = trainingOf(team);
  if (active.length === 0) return "No active agent yet";
  if (!t.on) return "Off";
  const last = lastSession(t, now, zone);
  if (!last) return `The first is on ${longDay(nextSession(t, now, zone), zone)}`;
  const trained = active.filter((m) => Date.parse(learnedAt(m) ?? "") >= last.getTime()).length, missed = all.filter((m) => retrainingState(m, team, runs, now, zone) === "missed").length;
  return `${trained} of ${active.length} active ${active.length === 1 ? "agent" : "agents"} re-trained${missed ? `, ${missed} missed it` : ""}`;
}
/** The two sentences of the red banner on the page of an agent that missed it; null for any other. */
export function missedBanner(member: Member, team: Team, runs: Run[], now: Date, zone = localZone()): [string, string] | null {
  if (retrainingState(member, team, runs, now, zone) !== "missed") return null;
  return [
    `${member.name} missed the re-training on the Company Ontology of ${longDay(lastSession(trainingOf(team), now, zone)!, zone)}.`,
    member.enabled ? `It last learned on ${longDay(learnedAt(member)!, zone)}, so it may work from old facts.` : "It is stopped: set it to Active and save first.",
  ];
}
/** Beside the button in the group Profile. */
export function retrainingNote(member: Member, team: Team, now: Date, zone = localZone()): string {
  const learned = learnedAt(member), t = trainingOf(team);
  return [...(learned ? [`Last learned ${longDay(learned, zone)}.`] : []), t.on ? `Next re-training ${longDay(nextSession(t, now, zone), zone)}.` : "Re-training is off."].join(" ");
}
export function retrainingSteps(team: Team): { title: string; points: string[] }[] {
  const pages = (team.ontology ?? []).length;
  return [
    { title: "Every month", points: [`Day ${trainingOf(team).day} at ${SESSION_HOUR}:00`, "Every active agent, one after the other"] },
    { title: "Pages that changed", points: ["What is new since it last learned"] },
    { title: "The whole Company Ontology", points: [`${pages} page${pages === 1 ? "" : "s"}`] },
    { title: "Confirmation", points: [`The agent answers ${CONFIRM_WORD} and says what it will do differently`, "One that missed it is flagged on its page"] },
  ];
}

// ---- The run ----

/** The task of one agent: the pages that changed since it last learned come first. */
export function retrainingInput(member: Member, team: Team, zone = localZone()): string {
  const pages = team.ontology ?? [], learned = learnedAt(member);
  const changed = (p: OntologyPage) => !!learned && Date.parse(p.updatedAt) > Date.parse(learned);
  const first = pages.filter(changed);
  const task = [
    `This is your monthly re-training on the Company Ontology of ${team.company.name.trim() || "the company"}. ${learned ? `You last learned it on ${clockDay(new Date(learned), zone)}.` : "You have not learned it before."} Read all of it before you answer.`,
    !learned ? "1. Every page is new to you." : first.length ? `1. Read the pages that changed since then first: ${first.map((p) => p.title).join(", ")}.` : "1. No page changed since then.",
    "2. Read every other page below again.",
    `3. Read the company profile and the goals, and what ${ceoName(team)} told all agents, above.`,
    `Then answer with the word ${CONFIRM_WORD} alone on the first line, followed by at most five short points: what is new for your work, and what you will do differently because of it. When nothing changed for your work, say so in one point and name the rule that matters most to it. If something you need is missing or two pages disagree, end with one line that starts with "Question:". Use no tools.`,
  ].join("\n");
  return [task, ...pagesText([...first, ...pages.filter((p) => !changed(p))])].join("\n\n");
}
/** The member after it confirmed. One that was never onboarded is onboarded too. */
export const retrained = (member: Member, at: string, note: string): Member => ({ ...member, ...(member.onboardedAt ? {} : { onboardedAt: at, onboardingNote: note }), trainedAt: at, trainingNote: note, updatedAt: at });
