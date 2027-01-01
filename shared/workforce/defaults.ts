// The company's default tools and skills (spec section 69) and the agents' badge IDs (spec section 70). All of it is
// pure: the store applies it each time the team file is read or written.
import { LISTS, placeOf, put, type ListName } from "./allowList";
import { GALLERY } from "./gallery";
import type { Connector, Member, Resigned, SwitchedOff, Team } from "./types";

export const BUILTIN_NAMES = ["planner", "board"] as const;
export const DEFAULT_TAG = "Company default";
export const DEFAULTS_TITLE = "Default tools and skills";
export const DEFAULTS_HINT = "Every agent has these, switched on. Switch one off for a single agent on its page, under Tools & Skills.";
export const DEFAULTS_NONE = "No defaults. Each agent has only what is on its own list.";
export const DEFAULTS_ADD = "Add to the defaults";
export const ACCOUNT_CONNECTORS_SWITCH = "Use the connectors of its AI account";
export const ACCOUNT_CONNECTORS_HINT = "On: an agent on a Claude or ChatGPT subscription reaches a connector through that account when you have not connected it in the app. Off: it uses only what you connected in the app, or an account of its own.";
/** The ready-made connectors of the first set-up in LahLah OPC. */
export const FIRST_DEFAULTS = ["Gmail", "Google Calendar", "Firecrawl"];

const isObject = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === "object" && !Array.isArray(raw);

/** The defaults as the file has them: an object (also an empty one) is a company that had its first set-up; anything else is none yet. */
export function readDefaults(raw: unknown): SwitchedOff | undefined {
  if (!isObject(raw)) return undefined;
  const out: Record<string, unknown> = { ...raw };
  for (const list of LISTS) {
    const ids = Array.isArray(out[list]) ? [...new Set((out[list] as unknown[]).filter((x): x is string => typeof x === "string" && !!x))] : [];
    if (ids.length) out[list] = ids;
    else delete out[list];
  }
  return out as SwitchedOff;
}

export const isDefault = (team: Pick<Team, "defaults">, list: ListName, id: string): boolean => !!(team.defaults?.[list] as string[] | undefined)?.includes(id);
/** Whether the company has had its first set-up. */
export const hasDefaults = (team: Pick<Team, "defaults">): boolean => isObject(team.defaults);

/** Keeps the defaults to what the company has, each once. The same team when nothing changes. */
export function tidyDefaults<T extends Pick<Team, "defaults" | "connectors" | "skills">>(team: T): T {
  const before = team.defaults;
  if (!isObject(before)) return team;
  const known: Record<ListName, Set<string>> = {
    connectorIds: new Set(team.connectors.map((c) => c.id)), builtinTools: new Set<string>(BUILTIN_NAMES), skillIds: new Set(team.skills.map((s) => s.id)),
  };
  const lists: Record<string, unknown> = { ...before };
  for (const list of LISTS) {
    const kept = [...new Set((before[list] ?? []) as string[])].filter((id) => known[list].has(id));
    if (kept.length) lists[list] = kept;
    else delete lists[list];
  }
  return JSON.stringify(before) === JSON.stringify(lists) ? team : { ...team, defaults: lists as SwitchedOff };
}

/**
 * Keeps the defaults to what the company has, and puts each on the list of every agent that has it neither on its list
 * nor switched off. The same team when nothing changes, and when the company has no defaults yet.
 */
export function applyDefaults(team: Team, now: string): Team {
  if (!isObject(team.defaults)) return team;
  const tidy = tidyDefaults(team), defaults = tidy.defaults as SwitchedOff;
  let moved = false;
  const members = tidy.members.map((m) => {
    if (m.kind !== "agent") return m;
    let next: Member = m;
    for (const list of LISTS) {
      for (const id of (defaults[list] ?? []) as string[]) {
        if (placeOf(next, list, id) !== "gone") continue;
        const { switchedOff, ...patch } = put(next, list, id, "on");
        const { switchedOff: _old, ...rest } = next;
        next = { ...rest, ...patch, ...(switchedOff ? { switchedOff } : {}) } as Member;
      }
    }
    if (next === m) return m;
    moved = true;
    return { ...next, updatedAt: now };
  });
  return moved ? { ...tidy, members } : tidy;
}

/** Puts something on the defaults or takes it off. Taking it off changes no agent. */
export function setDefault(team: Team, list: ListName, id: string, on: boolean, now: string): Team {
  const lists = { ...(isObject(team.defaults) ? team.defaults : {}) } as Record<string, unknown>;
  const rest = ((lists[list] ?? []) as string[]).filter((x) => x !== id);
  const next = on ? [...rest, id] : rest;
  if (next.length) lists[list] = next;
  else delete lists[list];
  return applyDefaults({ ...team, defaults: lists as SwitchedOff }, now);
}

/**
 * The first set-up of LahLah OPC, once: Gmail, Google Calendar and Firecrawl. One the company does not have yet is
 * added to its connectors, without a sign-in. The same team when it has its defaults already.
 */
export function firstDefaults(team: Team, newId: () => string, now: string): Team {
  if (hasDefaults(team)) return team;
  const connectors: Connector[] = [...team.connectors];
  const ids: string[] = [];
  for (const name of FIRST_DEFAULTS) {
    const ready = GALLERY.find((g) => g.name === name);
    if (!ready) continue;
    let found = connectors.find((c) => c.url === ready.url);
    if (!found) {
      found = { id: newId(), name: ready.name, url: ready.url, enabled: true, updatedAt: now };
      connectors.push(found);
    }
    ids.push(found.id);
  }
  return applyDefaults({ ...team, connectors, defaults: ids.length ? { connectorIds: ids } : {} }, now);
}

/**
 * True when a connector is left out of a run without a note and without a call to the network: a company default
 * that the owner did not connect in the app (`own` false) and that no AI account of the agent gives it (`door` is
 * not "account"). A connector the CEO put on an agent's list by hand is never left out quietly.
 */
export const leftOutQuietly = (isCompanyDefault: boolean, own: boolean, door: "own" | "account" | "none"): boolean =>
  isCompanyDefault && !own && door !== "account";

/** True when every connector of the team is one the first set-up made and nothing was done with them: such a team is still new. */
export const onlyFirstConnectors = (team: Pick<Team, "connectors" | "defaults">): boolean =>
  team.connectors.every((c) => isDefault(team, "connectorIds", c.id) && GALLERY.some((g) => g.url === c.url && FIRST_DEFAULTS.includes(g.name)));

// ---- Badges (spec section 70) ----

export const RESIGNED_MAX = 500;
/** `A0001`, `A0123`, `A10000`. */
export const badgeText = (n: number): string => `A${String(n).padStart(4, "0")}`;
/** The number of a badge, or null when it is not one: `A` and four digits or more, above 0. */
export function badgeNumber(badge: unknown): number | null {
  if (typeof badge !== "string" || !/^A\d{4,}$/.test(badge)) return null;
  const n = Number(badge.slice(1));
  return Number.isSafeInteger(n) && n > 0 && badgeText(n) === badge ? n : null;
}

/** The agents that resigned, as the file has them: one without a badge is skipped, and the newest 500 are kept. */
export function readResigned(raw: unknown): Resigned[] {
  const list = (Array.isArray(raw) ? raw : []).flatMap((r): Resigned[] => {
    if (!isObject(r) || typeof r.badge !== "string" || !r.badge) return [];
    const { role, ...rest } = r;
    const what = typeof role === "string" ? role.trim() : "";
    return [{ ...rest, badge: r.badge, name: typeof r.name === "string" ? r.name : "", ...(what ? { role: what } : {}), at: typeof r.at === "string" ? r.at : "" } as Resigned];
  });
  return list.slice(-RESIGNED_MAX);
}

/** `lastBadge` as the file has it: a whole number above 0, else 0. */
export const readLastBadge = (raw: unknown): number => (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? raw : 0);

/**
 * Gives every agent its badge: a number is never given twice. `lastBadge` is raised to the highest number in the file,
 * the resigned ones too; a badge that is not one, that a person has, or that an agent earlier in the file has already
 * is taken off; each agent without one gets the next number, in the order of the file. The same team when nothing changes.
 */
export function giveBadges(team: Team, now: string): Team {
  let last = readLastBadge(team.lastBadge);
  for (const r of team.resigned ?? []) last = Math.max(last, badgeNumber(r.badge) ?? 0);
  for (const m of team.members) if (m.kind === "agent") last = Math.max(last, badgeNumber(m.badge) ?? 0);
  const taken = new Set<string>();
  let changed = false;
  const kept = team.members.map((m) => {
    if (m.badge === undefined) return m;
    if (m.kind === "agent" && badgeNumber(m.badge) !== null && !taken.has(m.badge)) {
      taken.add(m.badge);
      return m;
    }
    changed = true;
    const { badge: _badge, ...rest } = m;
    return { ...rest, ...(m.kind === "agent" ? { updatedAt: now } : {}) } as Member;
  });
  const members = kept.map((m) => {
    if (m.kind !== "agent" || m.badge) return m;
    changed = true;
    last += 1;
    return { ...m, badge: badgeText(last), updatedAt: now };
  });
  if (!changed && last === readLastBadge(team.lastBadge) && (last > 0) === (team.lastBadge !== undefined)) return team;
  const { lastBadge: _last, ...rest } = team;
  return { ...rest, ...(changed ? { members } : {}), ...(last > 0 ? { lastBadge: last } : {}) } as Team;
}

/** Notes that an agent resigned, before it is taken out of the team. A person, or an agent without a badge, is not listed. */
export function noteResigned(team: Team, member: Member, now: string): Team {
  if (member.kind !== "agent" || !member.badge) return team;
  const role = member.role.trim();
  const resigned = [...(team.resigned ?? []), { badge: member.badge, name: member.name, ...(role ? { role } : {}), at: now }].slice(-RESIGNED_MAX);
  return { ...team, resigned };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `A0003 · Mia, Marketing · resigned 1 Jan 2027`, with the day in local time. */
export function resignedLine(r: Resigned): string {
  const at = new Date(r.at);
  const day = Number.isFinite(at.getTime()) ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : "";
  return `${r.badge} · ${r.name}${r.role ? `, ${r.role}` : ""} · resigned${day ? ` ${day}` : ""}`;
}

/** What is done each time the team file changes, in this order: the defaults reach every agent, then every agent has its badge. */
export const settleTeam = (team: Team, now: string): Team => giveBadges(applyDefaults(team, now), now);
