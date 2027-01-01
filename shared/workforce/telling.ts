// What a scheduled job tells the CEO (spec section 23), and the lines of a report that are for the CEO (section 39).
import type { Schedule } from "./types";
import { linked, SHAPE_RULE, withoutLastLink } from "./links";
import { rightWeekdays, weekdayRule } from "./weekday";

/** `execution`: nothing, not even a failure; its runs are on Agentic Workflows ▸ Execution. */
export type Telling = "everything" | "act" | "phone" | "problems" | "execution";
export const TELLINGS: [Telling, string][] = [
  ["everything", "Everything it reports"], ["act", "Only what I must act on"], ["phone", "On my phone only, when I must act"], ["problems", "Only problems"], ["execution", "Nothing: Execution only"],
];
export const tellingOf = (job: Pick<Schedule, "tells"> | undefined): Telling => TELLINGS.find(([id]) => id === job?.tells)?.[0] ?? "everything";
/** Whether a report, or a run that failed, is in CEO Update. */
export const showsUpdate = (t: Telling, failed: boolean) => t !== "execution" && (failed || t === "everything" || t === "act");
/** Whether a report goes to the phone, for an agent whose chat gets the results of its jobs. A failure always does. */
export const phonesReport = (t: Telling) => t !== "problems" && t !== "execution";
/** The first point of the box Report to the CEO (spec section 27). */
export const TELLING_POINT: Record<Telling, string> = {
  everything: "The answer appears in CEO Update", act: "Only what the CEO must act on or decide appears in CEO Update",
  phone: "Only a run that failed appears in CEO Update", problems: "Only a run that failed appears in CEO Update", execution: "Nothing appears in CEO Update",
};

export type Topic = "opportunity" | "risk" | "schedule";
export const TOPICS: [Topic, string][] = [["opportunity", "Opportunity"], ["risk", "Risk"], ["schedule", "Schedule"]];
/** One thing a report has for the CEO. `text` is empty when the line names the topics only. */
export interface Point { topics: Topic[]; text: string }

const ACT_RULE = "The CEO wants to hear from this job only what matters to a CEO: a client, a sale, a quote, an order or a payment; a deadline or an officer's request; an important or clashing appointment; a decision, or a step only the CEO can take. Leave out routine status, work that went as planned, problems that clear by themselves, and small things that staff can settle, also when a client wrote them: one person asking about a product or a course, one learner who cannot register, upload a file or log in, a change of laptop or room. This goes before what the instructions of the job say about reporting. When nothing of that kind is new, answer exactly [SILENT].";
const LINES_RULE = "Begin the report with what in it is for the CEO: one line for each thing, the most important first, five lines at most. A line is `CEO:`, one word, a colon and one plain sentence of at most 18 words that says who or what it is and what the CEO has to do. The word is opportunity (a chance to grow revenue that can still be won: a new client, a bigger or repeat order, a group or in-house class, a tender, a partnership, or a new product that buyers ask for; and every quotation to send, re-send or follow up, also for a sale already agreed), risk (a deadline, a complaint, money, security, a client or a sizeable sale that could be lost, or something serious that went wrong) or schedule (an important or clashing appointment). Routine work is not an opportunity: one person asking about a product or a course, a registration, a payment, support, or the other paperwork of a sale already agreed, such as an invoice. It gets no line. Neither does a small thing that staff can settle, such as one learner who cannot register, upload a file or log in, or a change of laptop or room. Do not call it a risk to give it a line. For example: `CEO: risk: The hall is not confirmed for Friday; call the venue today.` Give a line only to what is new in this report or has become urgent since the last one, and that the CEO can act on now. So no line for what is still open from before, for what is settled, or for what waits for somebody else; those stay in the full report. When nothing is left, write the one line `CEO: none`. After these lines comes the full report. The app shows the lines in CEO Update and takes them off the report.";
/** What the app adds to the task of a job: how to report, the weekdays, and what the CEO already has from the jobs. */
export function reportRules(job: Pick<Schedule, "tells">, told: string[], now: Date = new Date()): string {
  const t = tellingOf(job);
  const parts = [...(t === "act" || t === "phone" ? [ACT_RULE] : []), ...(showsUpdate(t, false) ? [LINES_RULE, SHAPE_RULE] : [])];
  if (parts.length === 0) return "";
  parts.push(weekdayRule(now));
  if (told.length > 0 && showsUpdate(t, false)) parts.push(`What the CEO already has, from this job and the others. Give none of these a \`CEO:\` line again, also not in other words, unless something about it changed since or its deadline is today.\n${told.map((x) => `- ${x}`).join("\n")}`);
  return `## Your report\n\n${parts.join("\n\n")}`;
}

/** A link's words without its address. */
const linkless = (text: string) => text.replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, "$1");
/** A line without its Markdown marks, list mark and sources in brackets. */
export const plainLine = (line: string) =>
  linkless(linked(withoutLastLink(line).replace(/\s*\(\[[^\]\n]+\]\([^)\s]*\)\)/g, "").replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""))).replace(/[*`]/g, "").replace(/^[_\s]+|[_\s]+$/g, "");

/** One line; null when it is part of the report, such as a sentence that happens to start so. */
function pointOf(line: string): Point | null {
  const m = /^ceo:\s*([a-z,& ]*)(.*)$/i.exec(plainLine(line));
  if (!m) return null;
  const words = m[1].toLowerCase().split(/[^a-z]+/).filter((w) => w && w !== "and"), after = m[2].replace(/^[:.–—\-\s]+/, "");
  if (words.join() === "none") return after ? null : { topics: [], text: "" };
  if (words.length === 0 || !words.every((w) => TOPICS.some(([id]) => id === w))) return null;
  return { topics: TOPICS.map(([id]) => id).filter((id) => words.includes(id)), text: after };
}
/**
 * The `CEO:` lines at the start of a report, and the report without them. `points` is null when there are none, and empty for `CEO: none`.
 * With the time of the run, its weekdays are put right.
 */
export function readReport(report: string, at?: string | number): { points: Point[] | null; text: string } {
  let rest = (at === undefined ? report : rightWeekdays(report, at)).trim(), points: Point[] | null = null;
  for (;;) {
    const line = rest.split(/\r?\n/, 1)[0], point = pointOf(line);
    if (!point) break;
    points = [...(points ?? []), ...(point.topics.length > 0 ? [point] : [])];
    rest = rest.slice(line.length).trim();
  }
  // Only the lines: they are the report.
  if (!rest && points) rest = points.map((p) => p.text).filter(Boolean).join("\n");
  return { points, text: rest };
}

/** The topics of a report without the lines, by the name of its job. */
export function topicsByName(name: string): Topic[] {
  const has = (...words: string[]) => words.some((w) => name.toLowerCase().includes(w));
  return [...(has("opportunit", "business brief", "business strategy") ? ["opportunity" as const] : []), ...(has("risk", "project update") ? ["risk" as const] : []), ...(has("morning brief", "daily brief") ? ["schedule" as const] : [])];
}

const HEADLINE_MAX = 140;
const short = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > HEADLINE_MAX ? `${t.slice(0, HEADLINE_MAX - 1)}…` : t; };
const markOf = (line: string) => { const m = /^(?:([-*•])|\d+[.)])\s+/.exec(line); return m ? m[1] ?? "1" : null; };
/**
 * The title of a report without `CEO:` lines: the first point of its first list, and how many more points that list has.
 * Without a list, the first line that is not a heading and has a sentence.
 */
export function headline(report: string): { text: string; more: number } | null {
  const lines = report.split(/\r?\n/).filter((l) => l.trim());
  const first = lines.findIndex((l) => markOf(l) !== null);
  if (first >= 0 && plainLine(lines[first])) {
    // Indented lines belong to the point above them; the next heading ends the list.
    const after = lines.slice(first + 1).filter((l) => !/^\s/.test(l)), end = after.findIndex((l) => markOf(l) !== markOf(lines[first]));
    return { text: short(plainLine(lines[first])), more: end < 0 ? after.length : end };
  }
  const prose = lines.map((l) => l.trim()).filter((l) => !(l.startsWith("#") || l.endsWith(":") || (l.startsWith("**") && l.endsWith("**"))) && plainLine(l));
  const line = prose.find((l) => /[.!?](\W|$)/.test(l)) ?? prose[0];
  return line ? { text: short(plainLine(line)), more: 0 } : null;
}
