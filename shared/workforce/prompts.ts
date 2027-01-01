// The Prompt Library (spec section 75): the CEO's prompt templates with {{blanks}}. Pure rules only: reading blanks,
// filling them, the starter templates, the list in the team file, and the words the page says.
import starters from "./promptStarters.json";
import { ceoName } from "./team";
import { allCrews, type Crew } from "./teams";
import type { Member, Team } from "./types";

/** One template. Unknown fields of the file are kept. */
export interface Prompt {
  id: string;
  title: string;
  text: string;
  /** One line on what it is for. Left out when empty. */
  about?: string;
  /** The label it is grouped under. Left out when empty. */
  group?: string;
  /** Who it is usually sent to: an agent's id, or `team:<team id>` as the chat remembers a team (section 44). Left out when empty. */
  to?: string;
  updatedAt: string;
  [more: string]: unknown;
}

export const PROMPT_LIMITS = { title: 80, about: 200, group: 40, text: 8000, count: 300, name: 40 } as const;
export const JOBS_GROUP = "Scheduled Jobs", JOB_PREFIX = "job-", STARTER_PREFIX = "starter-", TEAM_PREFIX = "team:";
/** The names the app fills in by itself, in small letters. */
export const BUILTINS = ["today", "weekday", "company", "ceo", "agent"] as const;

export const PROMPTS = {
  page: "Prompt Library",
  intro: "Prompts you use again and again. Write a blank as {{name}} and fill it in when you use the template.",
  search: "Search templates", more: "More", add: "Add Template", noGroup: "No Group",
  empty: "No templates yet. Add one, or add the starter templates.",
  nothingFound: "No template matches your search.",
  startersAgain: "Add the Starter Templates Again", bringIn: "Bring In From Scheduled Jobs…",
  use: "Use", edit: "Edit", duplicate: "Duplicate", delete: "Delete",
  deleteNote: "It is taken out of the library on all your devices.", deleteButton: "Delete Template",
  newTitle: "New Template", editTitle: "Edit Template",
  fieldTitle: "Title", fieldGroup: "Group", fieldTo: "Usually Sent To", fieldAbout: "What It Is For", fieldText: "Prompt",
  hintTitle: "Such as Weekly Report", hintGroup: "Such as Sales", hintAbout: "One line, shown on the card",
  choose: "Choose", nobody: "Nobody in particular", teams: "Teams", agents: "Agents",
  blanksHint: "A blank is {{name}}. A blank with a ready answer is {{name|answer}}. The app fills in {{today}}, {{weekday}}, {{company}}, {{ceo}} and {{agent}} by itself.",
  noBlanksYet: "No blanks yet.", cancel: "Cancel", save: "Save",
  noTitle: "Give the template a title.", noText: "Write the prompt.", full: `The library is full. It holds ${PROMPT_LIMITS.count} templates.`,
  needed: "Needed", noBlanks: "This template has no blanks.",
  sendTo: "Send To", chooseReceiver: "Choose an agent or a team", finished: "The Finished Prompt",
  copy: "Copy", copied: "Copied", send: "Send", chooseWho: "Choose who gets it.",
  chatHelp: "Use a template from the Prompt Library", chatEmpty: "No templates yet. Add them on CEO ▸ Prompt Library.", put: "Put in the Chat Box",
  bringInQuestion: "Bring in the instructions of your scheduled jobs?",
  bringInNote: "Each scheduled job with an agent becomes one template. The jobs are not changed. The templates are kept in the team file, which your other devices share.",
  bringInButton: "Bring In",
} as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** `3 templates`, `1 template`: beside the page's title and a group's name. */
export const countLine = (n: number) => plural(n, "template");
/** The tag on a card: the blanks the CEO fills in. */
export const blanksTag = (n: number) => (n === 0 ? "No blanks" : plural(n, "blank"));
export const charsLine = (text: string) => `${Array.from(text).length} of 8,000 characters`;
export const deleteQuestion = (title: string) => `Delete ${title}?`;
/** What the form says when blanks are left empty. */
export const missingLine = (names: string[]) => (names.length ? `Fill in: ${names.join(", ")}.` : "");
/** What the page says after Add the Starter Templates Again. */
export const startersLine = (added: number) => (added === 0 ? "All the starter templates are in the library." : `Added ${plural(added, "starter template")}.`);
/** What the page says after Bring In From Scheduled Jobs. */
export function broughtLine(added: number, already: number, cutShort: number): string {
  if (added === 0) return already > 0 ? "Nothing new. Every scheduled job with instructions is in the library already." : "No scheduled job has an agent and instructions.";
  return `Added ${plural(added, "template")} to the group ${JOBS_GROUP}.${cutShort > 0 ? ` ${cutShort} ${cutShort === 1 ? "was" : "were"} cut to 8,000 characters.` : ""}`;
}

/** Cut to `limit` characters, never through the middle of one. */
const cutTo = (text: string, limit: number) => (text.length <= limit ? text : Array.from(text).slice(0, limit).join(""));
/** One line: no spaces or line breaks at the ends, each run of them inside is one space, cut to the limit. */
export const oneLine = (text: unknown, limit: number) => cutTo((typeof text === "string" ? text : "").split(/\s+/).filter(Boolean).join(" "), limit);

/** A template as it is kept: its lines made one line, its text cut; what is empty is left out. Unknown fields stay. */
function tidy(p: Prompt, text: string): Prompt {
  const { id, title, text: _text, about: _about, group: _group, to: _to, updatedAt, ...extra } = p;
  const about = oneLine(p.about, PROMPT_LIMITS.about), group = oneLine(p.group, PROMPT_LIMITS.group), to = typeof p.to === "string" ? p.to : "";
  return { id, title: oneLine(title, PROMPT_LIMITS.title), text, ...(about ? { about } : {}), ...(group ? { group } : {}), ...(to ? { to } : {}), updatedAt, ...extra };
}

/** The templates of a team file. An entry without an id is left out, and so is a second one with an id that came earlier. */
export function readPrompts(raw: unknown): Prompt[] {
  const seen = new Set<string>(), out: Prompt[] = [];
  for (const one of Array.isArray(raw) ? raw : []) {
    if (!one || typeof one !== "object" || Array.isArray(one)) continue;
    const o = one as Record<string, unknown>;
    if (typeof o.id !== "string" || !o.id || seen.has(o.id)) continue;
    seen.add(o.id);
    const at = typeof o.updatedAt === "string" && Number.isFinite(Date.parse(o.updatedAt)) ? o.updatedAt : new Date(0).toISOString();
    out.push(tidy({ ...o, id: o.id, title: "", text: "", updatedAt: at, ...(typeof o.title === "string" ? { title: o.title } : {}) } as Prompt, cutTo(typeof o.text === "string" ? o.text : "", PROMPT_LIMITS.text)));
  }
  return out.slice(0, PROMPT_LIMITS.count);
}

/** The team with this library. `prompts` is left out when empty; `promptStarters` is `true` or left out. */
export function withPrompts(team: Team, prompts: Prompt[], hadStarters: boolean = team.promptStarters === true): Team {
  const { prompts: _prompts, promptStarters: _starters, ...rest } = team;
  return { ...rest, ...(prompts.length ? { prompts: prompts.slice(0, PROMPT_LIMITS.count) } : {}), ...(hadStarters ? { promptStarters: true as const } : {}) };
}

// ---- Blanks ----

/** A blank of a template: `{{name}}` or `{{name|ready answer}}`. */
export interface Blank {
  /** The name as it was first written. */
  name: string;
  /** The name in small letters: two spellings of one name are one blank. */
  key: string;
  /** The ready answer, or "" when there is none. */
  fallback: string;
}
export const isBuiltin = (blank: Blank) => (BUILTINS as readonly string[]).includes(blank.key);

const ENDS = /^[ \t]+|[ \t]+$/g;
const NAME = /^[\p{L}\p{N} _-]+$/u;
/** `{{`, then text without `{`, `}` or a line break, then `}}`. */
const BLANK = /\{\{([^{}\r\n\v\f\u0085\u2028\u2029]*)\}\}/g;

/** What stands between `{{` and `}}`, as a blank; null when it is not one and stays as plain text. */
export function blankInside(inside: string): Blank | null {
  const bar = inside.indexOf("|");
  const name = (bar < 0 ? inside : inside.slice(0, bar)).replace(ENDS, "").split(" ").filter(Boolean).join(" ");
  if (!name || Array.from(name).length > PROMPT_LIMITS.name || !NAME.test(name)) return null;
  return { name, key: name.toLowerCase(), fallback: bar < 0 ? "" : inside.slice(bar + 1).replace(ENDS, "") };
}

type Piece = { text: string } | { blank: Blank; written: string };
/** The text in pieces: plain text and blanks, read from the left, each match once. */
function pieces(text: string): Piece[] {
  const found: Piece[] = [];
  let plain = 0;
  BLANK.lastIndex = 0;
  for (let m = BLANK.exec(text); m; m = BLANK.exec(text)) {
    const blank = blankInside(m[1]);
    // Not a blank: it stays as it is, and the next `{` may start one.
    if (!blank) { BLANK.lastIndex = m.index + 1; continue; }
    if (plain < m.index) found.push({ text: text.slice(plain, m.index) });
    found.push({ blank, written: m[0] });
    plain = m.index + m[0].length;
  }
  if (plain < text.length) found.push({ text: text.slice(plain) });
  return found;
}

/** Every blank once, in the order of first appearance. Its ready answer is the first one written for it that is not empty. */
export function allBlanks(text: string): Blank[] {
  const found: Blank[] = [];
  for (const piece of pieces(text)) {
    if (!("blank" in piece)) continue;
    const old = found.find((b) => b.key === piece.blank.key);
    if (!old) found.push({ ...piece.blank });
    else if (!old.fallback) old.fallback = piece.blank.fallback;
  }
  return found;
}
/** The blanks the CEO is asked for: without the ones the app fills in. */
export const blanks = (text: string): Blank[] => allBlanks(text).filter((b) => !isBuiltin(b));

/** What the editor says about the blanks it found. */
export function blanksLine(text: string): string {
  const all = allBlanks(text), asked = all.filter((b) => !isBuiltin(b)).map((b) => b.name), own = all.filter(isBuiltin).map((b) => b.name);
  if (!all.length) return PROMPTS.noBlanksYet;
  return [asked.length ? `Blanks you fill in: ${asked.join(", ")}.` : "", own.length ? `Filled in by the app: ${own.join(", ")}.` : ""].filter(Boolean).join(" ");
}

export interface Filled {
  /** The finished prompt. A blank that is still missing stands in it as it was written. */
  text: string;
  /** The names of the blanks that have no answer and no ready answer, in order. */
  missing: string[];
}
/** True when the prompt may be sent, copied or put in a chat box. */
export const isReady = (filled: Filled) => filled.missing.length === 0 && filled.text.trim().length > 0;

/**
 * Fills the blanks. `values` are the CEO's answers by the blank's key; `builtins` what the app knows.
 * An answer is put in as it is: braces in an answer are never read as a blank.
 */
export function fillPrompt(text: string, values: Record<string, string>, builtins: Record<string, string>): Filled {
  const known = new Map(allBlanks(text).map((b) => [b.key, b]));
  const missing: string[] = [];
  let out = "";
  for (const piece of pieces(text)) {
    if (!("blank" in piece)) { out += piece.text; continue; }
    const first = known.get(piece.blank.key)!, typed = (values[first.key] ?? "").trim();
    const answer = isBuiltin(first) ? builtins[first.key] ?? "" : typed || first.fallback;
    if (answer) out += answer;
    else {
      out += piece.written;
      if (!missing.includes(first.name)) missing.push(first.name);
    }
  }
  return { text: out.trim(), missing };
}

// ---- Who it goes to ----

export type Receiver = { kind: "agent"; member: Member } | { kind: "team"; crew: Crew };

/** The agent or the team a `to` names. Null when it is empty, or names someone who is gone, a person, or an agent that is switched off. */
export function receiver(team: Team, to: string | undefined): Receiver | null {
  if (typeof to !== "string" || !to) return null;
  if (to.startsWith(TEAM_PREFIX)) {
    const crew = allCrews(team).find((c) => c.id === to.slice(TEAM_PREFIX.length));
    return crew ? { kind: "team", crew } : null;
  }
  const member = team.members.find((m) => m.id === to && m.kind === "agent" && m.enabled);
  return member ? { kind: "agent", member } : null;
}
/** As the prompt says it: an agent's name, or `the Marketing team`. Null when nobody. */
export const receiverName = (team: Team, to: string | undefined): string | null => {
  const who = receiver(team, to);
  return !who ? null : who.kind === "agent" ? who.member.name : `the ${who.crew.name} team`;
};
/** As a card's tag says it: an agent's name, or `Marketing team`. */
export const receiverTag = (team: Team, to: string | undefined): string | null => {
  const who = receiver(team, to);
  return !who ? null : who.kind === "agent" ? who.member.name : `${who.crew.name} team`;
};
/** The choices of Send To: every team (Everyone first), then the agents that are switched on. */
export const receivers = (team: Team): { teams: Crew[]; agents: Member[] } => ({ teams: allCrews(team), agents: team.members.filter((m) => m.kind === "agent" && m.enabled) });

const part = (now: Date, options: Intl.DateTimeFormatOptions, timeZone?: string) => new Intl.DateTimeFormat("en-GB", { ...options, ...(timeZone ? { timeZone } : {}) }).format(now);
/** What the app fills in by itself. `timeZone` is the device's own when left out. */
export function builtinValues(team: Team, to: string | undefined, now: Date = new Date(), timeZone?: string): Record<string, string> {
  return {
    today: `${part(now, { day: "numeric" }, timeZone)} ${part(now, { month: "long" }, timeZone)} ${part(now, { year: "numeric" }, timeZone)}`,
    weekday: part(now, { weekday: "long" }, timeZone),
    company: team.company.name.trim() || "the company",
    ceo: ceoName(team),
    agent: receiverName(team, to) ?? "the agent",
  };
}

// ---- The page ----

/**
 * The templates in their groups: the groups by name without regard to capitals, the ones without a group last under
 * `No Group`; in a group by title. A search must find each of its words in the title, the line, the group or the text.
 */
export function groupedPrompts(prompts: Prompt[], search = ""): { group: string; prompts: Prompt[] }[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = prompts.filter((p) => { const hay = [p.title, p.about ?? "", p.group ?? "", p.text].join("\n").toLowerCase(); return words.every((w) => hay.includes(w)); });
  const order = (a: string, b: string) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };
  const byTitle = (a: Prompt, b: Prompt) => order(a.title, b.title);
  const names: string[] = [];
  for (const p of shown) if (p.group && !names.some((n) => n.toLowerCase() === p.group!.toLowerCase())) names.push(p.group);
  const out = names.sort(order).map((group) => ({ group, prompts: shown.filter((p) => (p.group ?? "").toLowerCase() === group.toLowerCase()).sort(byTitle) }));
  const loose = shown.filter((p) => !p.group).sort(byTitle);
  return loose.length ? [...out, { group: PROMPTS.noGroup, prompts: loose }] : out;
}
/** The groups the library has, for the editor's menu Choose. */
export const groupNames = (prompts: Prompt[]): string[] => groupedPrompts(prompts).map((g) => g.group).filter((g) => g !== PROMPTS.noGroup);
/** The line on a card: what it is for, or the start of the text when there is none. */
export const cardLine = (p: Prompt): string => p.about || oneLine(p.text, 160);

// ---- Changes to the library ----

export type PromptEdit = { ok: true; prompts: Prompt[] } | { ok: false; error: string };

/** Saves a template, new or changed: tidied, with the time of now. */
export function savePrompt(prompts: Prompt[], prompt: Prompt, now: string): PromptEdit {
  const saved = tidy({ ...prompt, updatedAt: now }, cutTo((typeof prompt.text === "string" ? prompt.text : "").trim(), PROMPT_LIMITS.text));
  if (!saved.title) return { ok: false, error: PROMPTS.noTitle };
  if (!saved.text) return { ok: false, error: PROMPTS.noText };
  if (prompts.some((p) => p.id === saved.id)) return { ok: true, prompts: prompts.map((p) => (p.id === saved.id ? saved : p)) };
  if (prompts.length >= PROMPT_LIMITS.count) return { ok: false, error: PROMPTS.full };
  return { ok: true, prompts: [...prompts, saved] };
}

/** A copy directly after the template: a new id, `<title> copy`, the time of now. */
export function duplicatePrompt(prompts: Prompt[], id: string, newId: string, now: string): PromptEdit {
  const at = prompts.findIndex((p) => p.id === id);
  if (at < 0) return { ok: false, error: "That template no longer exists." };
  if (prompts.length >= PROMPT_LIMITS.count) return { ok: false, error: PROMPTS.full };
  const copy: Prompt = { ...prompts[at], id: newId, title: oneLine(`${cutTo(prompts[at].title, PROMPT_LIMITS.title - 5)} copy`, PROMPT_LIMITS.title), updatedAt: now };
  return { ok: true, prompts: [...prompts.slice(0, at + 1), copy, ...prompts.slice(at + 1)] };
}

/** The fifteen starter templates, in the order they are added. They name no customer and no person. */
export const STARTERS: Pick<Prompt, "id" | "title" | "group" | "about" | "text">[] = starters;

/**
 * Adds the starters the library does not have, by their ids. Without `again` only for a library that never had them:
 * from then on a starter that was deleted stays away.
 */
export function addStarters(team: Team, again: boolean, now: string): { team: Team; added: number } {
  if (!again && team.promptStarters === true) return { team, added: 0 };
  const prompts = [...(team.prompts ?? [])];
  let added = 0;
  for (const s of STARTERS) {
    if (prompts.some((p) => p.id === s.id) || prompts.length >= PROMPT_LIMITS.count) continue;
    prompts.push({ ...s, updatedAt: now });
    added++;
  }
  return { team: withPrompts(team, prompts, true), added };
}

/** A scheduled job as a template: its instructions are the prompt. Null for a job without an agent or without instructions. */
export function fromJob(job: { id: string; name: string; instructions: string; memberId?: string | null }, now: string): { prompt: Prompt; cut: boolean } | null {
  const text = job.instructions.trim();
  if (!job.memberId || !text || !job.id) return null;
  return {
    prompt: { id: JOB_PREFIX + job.id, title: oneLine(job.name || "Scheduled job", PROMPT_LIMITS.title), text: cutTo(text, PROMPT_LIMITS.text), about: oneLine(`From the scheduled job ${job.name}.`, PROMPT_LIMITS.about), group: JOBS_GROUP, to: job.memberId, updatedAt: now },
    cut: Array.from(text).length > PROMPT_LIMITS.text,
  };
}

/** The scheduled jobs of this team that an agent does, each as a template. A job is only read. */
export const jobPrompts = (team: Team, now: string): { prompt: Prompt; cut: boolean }[] =>
  team.members.filter((m) => m.kind === "agent").flatMap((m) => m.schedules.flatMap((s) => fromJob({ id: s.id, name: s.name, instructions: s.prompt, memberId: m.id }, now) ?? []));

/** Adds the templates made from scheduled jobs. One that is in the library already, by its id, is left as it is. */
export function bringIn(prompts: Prompt[], found: { prompt: Prompt; cut: boolean }[]): { prompts: Prompt[]; added: number; already: number; cut: number } {
  const next = [...prompts];
  let added = 0, already = 0, cutShort = 0;
  for (const one of found) {
    // The job Ontology scan (section 74) is run by the app itself with reading tools only: its text is never a template.
    if (one.prompt.id === JOB_PREFIX + "ontology-scan") continue;
    if (next.some((p) => p.id === one.prompt.id)) already++;
    else if (next.length < PROMPT_LIMITS.count) { next.push(one.prompt); added++; if (one.cut) cutShort++; }
  }
  return { prompts: next, added, already, cut: cutShort };
}

/**
 * A sample company's templates (`to` is a name): a member with that name gives its id, else a department with that
 * name gives `team:dept:<name in small letters>`, else the template has no `to`. Each gets a new id and the time of loading.
 */
export function samplePrompts(list: { title: string; text: string; about?: string; group?: string; to?: string }[], members: { id: string; name: string; department?: string }[], newId: () => string, at: string): Prompt[] {
  return list.flatMap((t) => {
    const member = members.find((m) => m.name === t.to), dept = t.to ? members.find((m) => (m.department ?? "").toLowerCase() === t.to!.toLowerCase() && m.department) : undefined;
    const to = member ? member.id : dept ? `${TEAM_PREFIX}dept:${t.to!.toLowerCase()}` : "";
    const saved = savePrompt([], { id: newId(), title: t.title, text: t.text, about: t.about, group: t.group, ...(to ? { to } : {}), updatedAt: at }, at);
    return saved.ok ? saved.prompts : [];
  });
}
