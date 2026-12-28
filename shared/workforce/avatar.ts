// The face of a member (spec section 21): which of the twelve robots or eight people it is, or a photo.
// Pure: both apps draw the same face from the same choice.
import type { Member } from "./types";

export const ROBOTS = 12, PEOPLE = 8;
export const PHOTO_SIZE = 160, PHOTO_MAX_BYTES = 30_000;
const PHOTO_START = "data:image/jpeg;base64,";

export const ROBOT_COLOURS = ["#C9603A", "#2F7F7C", "#2F62C9", "#B5820F", "#A8327A", "#5B52C8", "#3F8A4A", "#8A5A2B", "#4A5568", "#D2456B", "#1F8FA8", "#7A4FB3"] as const;
export const ROBOT_HEADS = ["oval", "rounded square", "dome", "hexagon", "tall"] as const;
export const ROBOT_EYES = ["two dots", "visor", "two squares", "one eye"] as const;
export interface RobotLook { n: number; colour: string; head: (typeof ROBOT_HEADS)[number]; antennas: 1 | 2; eyes: (typeof ROBOT_EYES)[number] }
/** Robot `n`, from 1. A number past twelve wraps. */
export function robotLook(n: number): RobotLook {
  const i = (((Math.trunc(n) - 1) % ROBOTS) + ROBOTS) % ROBOTS;
  return { n: i + 1, colour: ROBOT_COLOURS[i % 12], head: ROBOT_HEADS[i % 5], antennas: i % 3 === 1 ? 2 : 1, eyes: ROBOT_EYES[i % 4] };
}

export interface PersonLook { n: number; skin: string; hair: string; top: string; longHair: boolean; name: string }
const SKIN = ["#E8B98F", "#B97A56", "#F1CDB0", "#7B4B32"];
const HAIR = ["#211F1C", "#211F1C", "#16130F", "#16130F", "#9A9A9A", "#8A3B1E", "#16130F", "#16130F"];
const TOP = ["#2F7F7C", "#C9603A", "#2F62C9", "#A8327A", "#4A5568", "#3F8A4A", "#B5820F", "#5B52C8"];
/** Person `n`, from 1 to 8. Odd numbers have short hair and are "Man", even ones long hair and are "Woman". */
export function personLook(n: number): PersonLook {
  const i = n >= 1 && n <= PEOPLE ? Math.trunc(n) - 1 : 0;
  return { n: i + 1, skin: SKIN[i >> 1], hair: HAIR[i], top: TOP[i], longHair: i % 2 === 1, name: `${i % 2 ? "Woman" : "Man"} ${(i >> 1) + 1}` };
}

/** The bytes a `data:image/jpeg;base64,` URL holds, or -1 when it is not one. */
export function photoBytes(url: unknown): number {
  if (typeof url !== "string" || !url.startsWith(PHOTO_START)) return -1;
  const data = url.slice(PHOTO_START.length);
  if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return -1;
  return (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
}
export const validPhoto = (url: unknown): url is string => { const n = photoBytes(url); return n > 0 && n <= PHOTO_MAX_BYTES; };

const numbered = (value: unknown, word: string, max: number): number => {
  const m = typeof value === "string" ? new RegExp(`^${word}-([1-9]\\d?)$`).exec(value) : null;
  return m && Number(m[1]) <= max ? Number(m[1]) : 0;
};
/** What the member chose, or "" for no choice: an unknown value, a robot on a person, a person on an agent, `photo` without a photo. */
export function avatarChoice(member: Pick<Member, "kind" | "avatar" | "photo">): string {
  const a = member.avatar;
  if (member.kind === "agent") return numbered(a, "robot", ROBOTS) ? (a as string) : "";
  if (a === "photo") return validPhoto(member.photo) ? "photo" : "";
  return numbered(a, "person", PEOPLE) ? (a as string) : "";
}

export type Face = { kind: "robot"; id: string; look: RobotLook } | { kind: "person"; id: string; look: PersonLook } | { kind: "photo"; id: "photo"; url: string };
/** The face to draw. An agent without a choice has the robot of its place in the member list, plus one, wrapping after twelve; a person has person-1. */
export function faceOf(members: Member[], member: Member): Face {
  const choice = avatarChoice(member);
  if (member.kind === "agent") {
    const at = members.findIndex((m) => m.id === member.id);
    // A member that is not in the list yet is drawn as the next one.
    const look = robotLook(choice ? Number(choice.slice(6)) : (at < 0 ? members.length : at) + 1);
    return { kind: "robot", id: `robot-${look.n}`, look };
  }
  if (choice === "photo") return { kind: "photo", id: "photo", url: member.photo! };
  const look = personLook(choice ? Number(choice.slice(7)) : 1);
  return { kind: "person", id: `person-${look.n}`, look };
}

/** The side of the square cut from the middle of a picture, and where it starts. */
export function squareCrop(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}
/** The first JPEG that fits: `encode` is asked with a lower quality each time, from 0.9 down to 0.1. Null when none fits. */
export function fitPhoto(encode: (quality: number) => string): string | null {
  for (let q = 9; q >= 1; q--) {
    const url = encode(q / 10);
    if (validPhoto(url)) return url;
  }
  return null;
}
