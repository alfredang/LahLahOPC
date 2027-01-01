// Skills from skills.sh (spec section 59): what the CEO or an agent names, where the app fetches it, and the skills in
// what came back. Pure: electron/skillsShop.ts downloads the zip.
import { SKILL_TEXT_MAX, readSkillFile, type SkillText } from "./library";
import type { ToolDef } from "./providers";

/** A refusal with words for the CEO or the agent. */
import type { SkillFile } from "./types";
export class ShopProblem extends Error {}
export interface SkillSource { owner: string; repo: string; /** The one skill that was named. */ skill?: string }
/** What was found: where it is from, in words, and the skills. */
export interface FoundSkills { from: string; skills: SkillText[] }

export const SHOP_MAX_BYTES = 30 * 1024 * 1024;
export const SHOP_SECONDS = 20;
export const SHOP_LIST_MAX = 300;
/** The text files kept with a skill: how many, how long each, and how long together. */
export const SKILL_FILES_MAX = 40, SKILL_FILE_TEXT_MAX = 100_000, SKILL_FILES_TEXT_MAX = 600_000;
const TEXT_FILE = /\.(md|mdx|txt|json|ya?ml|csv|tsv|html?|css|xml|svg|toml|js|mjs|cjs|ts|tsx|jsx|py|sh|rb|go|sql)$/i;
export const FILES_HINT = (paths: string[]) => `Files of this skill, as text (open one with skill_read and \`file\`; a script in them is to read, it is never run): ${paths.join(", ")}`;
export const SKILL_FILE_MAX = 1_000_000;
export const SOURCE_HELP = "Give a skill as owner/repo, a skills.sh or GitHub link, or the npx skills add line.";
export const SHOP_OFFLINE = "GitHub could not be reached. Check the internet connection and try again.";
export const SHOP_SLOW = `GitHub did not answer in ${SHOP_SECONDS} seconds. Try again.`;
export const SHOP_NOTE = "Only text is read: each skill's SKILL.md and the text files in its folder. Nothing in the repository is run.";
export const INSTALL_HINT = "When the CEO asks you to add a skill from skills.sh or GitHub, use skill_install with what they gave you. It asks them first.";

const s = (description: string) => ({ type: "string", description });
export const SKILL_INSTALL: ToolDef = {
  name: "skill_install", description: "Add a skill from skills.sh or a public GitHub repository to the company's skills and switch it on for you. Only text is read: its SKILL.md and the text files in its folder. Nothing in the repository is run. The CEO is asked first.",
  schema: { type: "object", required: ["source"], properties: { source: s("What the CEO gave: owner/repo, owner/repo@skill, a skills.sh or GitHub link, or the whole npx skills add line."), skill: s("The skill's name, when the repository has several.") } },
};

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, REPO = /^[A-Za-z0-9._-]{1,100}$/, SKILL = /^[^\s/\\@]{1,100}$/;
const made = (owner: string, repo: string, skill = ""): SkillSource | null => {
  const name = repo.replace(/\.git$/i, "");
  if (!OWNER.test(owner) || !REPO.test(name) || /^\.+$/.test(name) || (skill && !SKILL.test(skill))) return null;
  return { owner, repo: name, ...(skill ? { skill } : {}) };
};

/** What a field or an agent was given: `owner/repo`, `owner/repo@skill`, an `npx skills add` line, or a skills.sh or GitHub link. Null when it is none of them. */
export function readSkillSource(raw: unknown): SkillSource | null {
  const words = (typeof raw === "string" ? raw : "").trim().split(/\s+/).filter(Boolean);
  // A whole line: the words before `add` are the command, and a flag may name the skill.
  const add = words.findIndex((w) => w.toLowerCase() === "add");
  const rest = add >= 0 && words.slice(0, add).every((w) => /^(npx|pnpx|bunx|skills(@[\w.-]+)?|-y|--yes)$/i.test(w)) && add > 0 ? words.slice(add + 1) : words;
  let named = "";
  const given: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (/^(--skill|-s)$/.test(rest[i])) named = rest[++i] ?? "";
    else if (/^--skill=/.test(rest[i])) named = rest[i].slice(8);
    else if (!/^-/.test(rest[i])) given.push(rest[i]);
  }
  if (given.length !== 1) return null;
  const one = given[0].replace(/^["']|["']$/g, "");
  const link = /^(?:https?:\/\/)?(?:www\.)?(skills\.sh|github\.com)\/(.*)$/i.exec(one);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(one) && !link) return null;
  if (link) {
    const parts = link[2].split(/[?#]/)[0].split("/").filter(Boolean);
    if (parts.length < 2) return null;
    if (link[1].toLowerCase() === "skills.sh") return parts.length > 3 ? null : made(parts[0], parts[1], named || parts[2]);
    // github.com/owner/repo/tree/<branch>/…/<skill folder>
    const folder = parts.length > 4 && (parts[2] === "tree" || parts[2] === "blob") ? parts.at(-1)!.replace(/^SKILL\.md$/i, "") || parts.at(-2)! : "";
    return parts.length > 2 && parts[2] !== "tree" && parts[2] !== "blob" ? null : made(parts[0], parts[1], named || (folder === parts[3] ? "" : folder));
  }
  const m = /^([^/@\s]+)\/([^/@\s]+)(?:@(.+))?$/.exec(one);
  return m ? made(m[1], m[2], named || m[3]) : null;
}

// ---- A skill from the chat box (spec section 71) ----

/** What the message box says under it, and the example in the answer to `/skill` alone. */
export const CHAT_SKILL_HINT = "Paste an npx skills add line to add a skill for this agent.";
/** Shown above the message box while what is typed is such a line. */
export const CHAT_SKILL_SENDS = (agent: string) => `Send adds this skill for ${agent}. You are asked first, and no model is called.`;
const RUNNER = /^(npx|pnpx|bunx|-y|--yes)$/i, SKILLS = /^skills(@[\w.-]+)?$/i;

/**
 * Whether a message in the chat is the CEO adding a skill by hand, and which one. `null`: an ordinary message, for the
 * agent. `{ source: null }`: it is the command, and what follows is no skill, so the app answers with SOURCE_HELP.
 * It is the command when the message is one line and either starts with `/skill` and a space, or its first words are
 * `skills add` with `npx`, `pnpx`, `bunx`, `-y` or `--yes` before them. A `$` or `>` in front and back-ticks around it
 * are left out first.
 */
export function chatSkillLine(message: unknown): { source: SkillSource | null } | null {
  let line = (typeof message === "string" ? message : "").trim();
  if (!line || /[\r\n]/.test(line)) return null;
  line = line.replace(/^`+|`+$/g, "").trim().replace(/^[$>]\s+/, "");
  const slash = /^\/skills?(?:\s+(.*))?$/i.exec(line);
  if (slash) return { source: readSkillSource(slash[1] ?? "") };
  const words = line.split(/\s+/), add = words.findIndex((w) => w.toLowerCase() === "add");
  if (add < 1 || !SKILLS.test(words[add - 1]) || !words.slice(0, add - 1).every((w) => RUNNER.test(w))) return null;
  return { source: readSkillSource(line) };
}

/** The app's own answers in the chat. */
export const CHAT_ADDED = (skill: string, agent: string) => `Added the skill ${skill} for ${agent}, switched on. ${agent} reads it when a task needs it.`;
export const CHAT_WHICH = (found: FoundSkills) => {
  const from = found.from.replace(/^github\.com\//, "");
  return `${from} has ${found.skills.length} skills: ${found.skills.map((x) => x.name).join(", ")}. Send it again with the one you want, for example: /skill ${from}@${found.skills[0].name}`;
};
export const CHAT_SAID_NO = (skill: string) => `You said no, so the skill ${skill} was not added.`;
export const CHAT_NO_ANSWER = (skill: string) => `There was no answer in 10 minutes, so the skill ${skill} was not added. Send the line again when you are ready.`;

/** Where the app fetches it: the repository's newest files as one zip. No sign-in and no API. */
export const zipUrl = ({ owner, repo }: SkillSource, base = "https://codeload.github.com") => `${base}/${owner}/${repo}/zip/HEAD`;
export const sourceName = ({ owner, repo }: SkillSource) => `${owner}/${repo}`;
export const sourceLabel = (source: SkillSource) => `github.com/${sourceName(source)}`;

export const notFound = (source: SkillSource) => `No public repository ${sourceName(source)} was found on GitHub. Check the name.`;
export const tooLarge = (source: SkillSource) => `${sourceName(source)} is larger than 30 MB, too large to look through.`;
export const noSkills = (source: SkillSource) => `${sourceName(source)} has no SKILL.md in it, so there is no skill to add.`;
export const noSuchSkill = (source: SkillSource, name: string, all: SkillText[]) => `${sourceName(source)} has no skill called ${name}. It has: ${all.map((x) => x.name).join(", ")}.`;

/** A zip as electron/readable.ts opens one. */
export interface ZipFiles { names: string[]; text(name: string): string | null; size?(name: string): number }

/**
 * The skills in a repository's zip: every SKILL.md, by its frontmatter, with its folder's name when it has none. In
 * the order of their names, at most 50. With `only`, the one with that name or in that folder.
 */
export function skillsIn(zip: ZipFiles, source: SkillSource, only = source.skill ?? ""): SkillText[] {
  const found: (SkillText & { folder: string })[] = [];
  for (const name of [...zip.names].sort()) {
    const parts = name.split("/");
    if (parts.at(-1) !== "SKILL.md" || parts.some((p) => p === ".." ) || (zip.size?.(name) ?? 0) > SKILL_FILE_MAX) continue;
    // The first folder is the zip's own (repo-main): a SKILL.md right in it is the repository's one skill.
    const folder = parts.length > 2 ? parts.at(-2)! : source.repo;
    try {
      const text = zip.text(name);
      if (text === null || text.length > SKILL_FILE_MAX) continue;
      const skill = readSkillFile(text.slice(0, SKILL_FILE_MAX), folder);
      if (found.some((x) => x.name.toLowerCase() === skill.name.toLowerCase())) continue;
      // The text files beside it: its references and templates. A SKILL.md at the top of the repository has the whole repository beside it, so none are kept.
      const home = `${parts.slice(0, -1).join("/")}/`, files: SkillFile[] = [];
      let room = SKILL_FILES_TEXT_MAX;
      for (const other of parts.length > 2 ? zip.names.filter((n) => n.startsWith(home)).sort() : []) {
        const rel = other.slice(home.length);
        if (files.length >= SKILL_FILES_MAX || !TEXT_FILE.test(rel) || /(^|\/)(SKILL\.md|LICEN[SC]E[^/]*|node_modules\/.*|\.[^/]*)$/i.test(rel) || rel.split("/").includes("..") || (zip.size?.(other) ?? 0) > SKILL_FILE_TEXT_MAX) continue;
        const body = zip.text(other);
        if (body === null || !body.trim() || body.length > SKILL_FILE_TEXT_MAX || body.length > room || body.includes("\u0000")) continue;
        room -= body.length;
        files.push({ path: rel, text: body });
      }
      found.push({ ...skill, instructions: skill.instructions.slice(0, SKILL_TEXT_MAX), ...(files.length ? { files } : {}), folder });
    } catch {
      // A SKILL.md that cannot be read is left out.
    }
  }
  if (!found.length) throw new ShopProblem(noSkills(source));
  const all = found.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).map(({ folder: _folder, ...skill }) => skill);
  if (!only) return all.slice(0, SHOP_LIST_MAX);
  const want = only.trim().toLowerCase(), one = found.find((x) => x.name.toLowerCase() === want) ?? found.find((x) => x.folder.toLowerCase() === want);
  if (!one) throw new ShopProblem(noSuchSkill(source, only.trim(), all.slice(0, SHOP_LIST_MAX)));
  const { folder: _folder, ...skill } = one;
  return [skill];
}

/** What an agent is told when a repository has several skills and none was named. */
export const ALREADY = (name: string) => `There is already a skill called ${name}. The CEO can rename or delete it on the Skills page first.`;
export const INSTALLED = (name: string) => `Added the skill ${name} and switched it on for you. Open it with skill_read when a task needs it.`;
export const whichSkill = (found: FoundSkills) => `${found.from.replace(/^github\.com\//, "")} has ${found.skills.length} skills: ${found.skills.map((x) => x.name).join(", ")}. Ask the CEO which one, then call skill_install again with \`skill\`.`;
