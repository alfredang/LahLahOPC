// The skills library that comes with the app, and reading a skill folder of one's own (a SKILL.md).
import library from "./library.json";
import type { Member, Skill, Team } from "./types";

export type SkillText = Pick<Skill, "name" | "description" | "instructions" | "files">;
export const LIBRARY: (SkillText & { id: string })[] = library;
export const SKILL_TEXT_MAX = 40_000;

/** An agent with more than this many skills gets those it was not written for here as a list, and opens one with skill_read. */
export const WHOLE_SKILLS = 5;
export function skillsOf(team: Team, member: Member): { whole: Skill[]; listed: Skill[] } {
  // A skill an agent learned is not given: it is listed under its own heading (spec section 17).
  const all = member.skillIds.flatMap((id) => team.skills.find((s) => s.id === id && !s.learnedBy) ?? []);
  const listed = all.length > WHOLE_SKILLS ? all.filter((s) => s.source) : [];
  return { whole: all.filter((s) => !listed.includes(s)), listed };
}

/** Reads a SKILL.md: name and description from its frontmatter, the rest is the instructions. Throws the reason when it cannot. */
export function readSkillFile(text: string, folder: string): SkillText {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const front = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(clean);
  const fields: Record<string, string> = {};
  let key = "";
  for (const line of front?.[1].split("\n") ?? []) {
    const start = /^([A-Za-z_-]+):[ \t]*(.*)$/.exec(line);
    // An indented line goes on with the value above, as after ">-" and "|".
    if (start) fields[(key = start[1].toLowerCase())] = /^[>|][+-]?$/.test(start[2].trim()) ? "" : start[2];
    else if (key && /^\s/.test(line)) fields[key] += ` ${line.trim()}`;
  }
  const value = (name: string) => (fields[name] ?? "").trim().replace(/^(["'])([\s\S]*)\1$/, "$2").replace(/\\"/g, '"').replace(/\s+/g, " ").trim();
  const instructions = (front ? clean.slice(front[0].length) : clean).trim();
  if (!instructions) throw new Error("This SKILL.md has no instructions in it.");
  if (instructions.length > SKILL_TEXT_MAX) throw new Error(`This skill is too long: ${instructions.length.toLocaleString("en")} characters, and at most ${SKILL_TEXT_MAX.toLocaleString("en")} fit.`);
  return { name: (value("name") || folder).slice(0, 80), description: value("description").slice(0, 500), instructions };
}
