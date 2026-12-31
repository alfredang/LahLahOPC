// The allow list of an agent (spec section 56): what the CEO lets it have, each entry switched on or off. What is
// on stays in `connectorIds`, `builtinTools` and `skillIds`, so everything that runs an agent reads only what it may use.
import type { Member, SwitchedOff } from "./types";

export const LISTS = ["connectorIds", "builtinTools", "skillIds"] as const;
export type ListName = (typeof LISTS)[number];
type Holder = Pick<Member, "kind" | ListName | "switchedOff">;
export type Place = "on" | "off" | "gone";

/** The switched-off entries as they are kept in the file: each once, and none that is on. Undefined when nothing is left, and for a person. */
export function cleanSwitchedOff(raw: unknown, member: Pick<Member, "kind" | ListName>): SwitchedOff | undefined {
  if (member.kind !== "agent" || !raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, unknown> = { ...raw };
  for (const list of LISTS) {
    const ids = Array.isArray(out[list]) ? (out[list] as unknown[]).filter((x): x is string => typeof x === "string" && !!x) : [];
    const off = [...new Set(ids)].filter((id) => !(member[list] as string[]).includes(id) && (list !== "builtinTools" || id === "planner" || id === "board"));
    if (off.length) out[list] = off;
    else delete out[list];
  }
  return Object.keys(out).length ? (out as SwitchedOff) : undefined;
}

/** Everything on one list, switched on or not. */
export const allowed = (m: Holder, list: ListName): string[] => [...(m[list] as string[]), ...(m.switchedOff?.[list] ?? [])];
export const placeOf = (m: Holder, list: ListName, id: string): Place =>
  (m[list] as string[]).includes(id) ? "on" : m.switchedOff?.[list]?.includes(id as never) ? "off" : "gone";

/** Puts one entry on the list, switches it, or takes it off: what changes on the member. */
export function put(m: Holder, list: ListName, id: string, to: Place): Partial<Member> {
  const on = (m[list] as string[]).filter((x) => x !== id), off = (m.switchedOff?.[list] ?? []).filter((x: string) => x !== id);
  const lists = { ...m, [list]: to === "on" ? [...on, id] : on } as Holder;
  return { [list]: lists[list], switchedOff: cleanSwitchedOff({ ...m.switchedOff, [list]: to === "off" ? [...off, id] : off }, lists) };
}
