// Spec section 21: which face a member has. The drawing itself is checked by the end-to-end run.
import { describe, expect, it } from "vitest";
import { PHOTO_MAX_BYTES, ROBOT_COLOURS, avatarChoice, faceOf, fitPhoto, personLook, photoBytes, robotLook, squareCrop, validPhoto } from "../shared/workforce/avatar";
import { applyOp } from "../shared/workforce/ops";
import { emptyTeam, newMember, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import type { Member, Team } from "../shared/workforce/types";

const jpeg = (bytes: number) => `data:image/jpeg;base64,${Buffer.alloc(bytes, 7).toString("base64")}`;
const agents = (n: number): Team => ({ ...emptyTeam(), members: Array.from({ length: n }, (_, i) => newMember("agent", { name: `Agent ${i + 1}` })) });
const faceId = (team: Team, m: Member) => faceOf(team.members, m).id;

describe("spec section 21: avatars", () => {
  it("test vector: a member without avatar and photo is written exactly as before", () => {
    const team: Team = { ...emptyTeam(), members: [newMember("human", { name: "Sam" }), newMember("agent", { name: "Atlas" })] };
    const text = serializeTeam(team);
    expect(text).not.toMatch(/"avatar"|"photo"/);
    expect(serializeTeam(parseTeam(text))).toBe(text);
    const raw = JSON.parse(text);
    raw.members[0].avatar = ""; raw.members[0].photo = ""; raw.members[1].avatar = "  "; raw.members[1].photo = null;
    expect(serializeTeam(readTeam(raw))).toBe(text);
  });

  it("draws the twelve robots from the one formula", () => {
    expect(ROBOT_COLOURS).toEqual(["#C9603A", "#2F7F7C", "#2F62C9", "#B5820F", "#A8327A", "#5B52C8", "#3F8A4A", "#8A5A2B", "#4A5568", "#D2456B", "#1F8FA8", "#7A4FB3"]);
    expect(robotLook(1)).toEqual({ n: 1, colour: "#C9603A", head: "oval", antennas: 1, eyes: "two dots" });
    expect(robotLook(2)).toEqual({ n: 2, colour: "#2F7F7C", head: "rounded square", antennas: 2, eyes: "visor" });
    expect(robotLook(5)).toEqual({ n: 5, colour: "#A8327A", head: "tall", antennas: 2, eyes: "two dots" });
    expect(robotLook(6)).toEqual({ n: 6, colour: "#5B52C8", head: "oval", antennas: 1, eyes: "visor" });
    expect(robotLook(12)).toEqual({ n: 12, colour: "#7A4FB3", head: "rounded square", antennas: 1, eyes: "one eye" });
    // No two of the twelve look the same.
    expect(new Set(Array.from({ length: 12 }, (_, i) => JSON.stringify({ ...robotLook(i + 1), n: 0 }))).size).toBe(12);
  });

  it("test vector: the third agent in the member list without a choice is robot-3: blue, dome head, one antenna, two squares", () => {
    const team = agents(14);
    const face = faceOf(team.members, team.members[2]);
    expect(face).toEqual({ kind: "robot", id: "robot-3", look: { n: 3, colour: "#2F62C9", head: "dome", antennas: 1, eyes: "two squares" } });
    // The automatic look wraps after twelve.
    expect([faceId(team, team.members[11]), faceId(team, team.members[12]), faceId(team, team.members[13])]).toEqual(["robot-12", "robot-1", "robot-2"]);
    // A new agent that is not in the list yet is the next one.
    expect(faceId(agents(4), newMember("agent"))).toBe("robot-5");
    // A choice wins over the place.
    expect(faceId(team, { ...team.members[2], avatar: "robot-9" })).toBe("robot-9");
  });

  it("test vector: robot-14 or any unknown value counts as no choice", () => {
    const team = agents(3);
    for (const avatar of ["robot-14", "robot-0", "robot-03", "robot-", "Robot-2", "person-1", "photo", "cat", "robot-2 "]) {
      expect(avatarChoice({ kind: "agent", avatar }), avatar).toBe("");
      expect(faceId(team, { ...team.members[1], avatar }), avatar).toBe("robot-2");
    }
    for (const avatar of ["person-9", "person-0", "robot-2", "photo", "x"]) {
      expect(avatarChoice({ kind: "human", avatar }), avatar).toBe("");
      expect(faceId(team, newMember("human", { avatar })), avatar).toBe("person-1");
    }
    expect(avatarChoice({ kind: "agent", avatar: "robot-12" })).toBe("robot-12");
    expect(avatarChoice({ kind: "human", avatar: "person-8" })).toBe("person-8");
    // An unknown value stays in the file as it was written.
    const kept = parseTeam(serializeTeam({ ...team, members: [{ ...team.members[0], avatar: "robot-14" }] }));
    expect(kept.members[0].avatar).toBe("robot-14");
  });

  it("has eight people: odd ones with short hair, even ones with long hair, in the colours of the table", () => {
    const table = [
      ["#E8B98F", "#211F1C", "#2F7F7C"], ["#E8B98F", "#211F1C", "#C9603A"], ["#B97A56", "#16130F", "#2F62C9"], ["#B97A56", "#16130F", "#A8327A"],
      ["#F1CDB0", "#9A9A9A", "#4A5568"], ["#F1CDB0", "#8A3B1E", "#3F8A4A"], ["#7B4B32", "#16130F", "#B5820F"], ["#7B4B32", "#16130F", "#5B52C8"],
    ];
    table.forEach(([skin, hair, top], i) => expect(personLook(i + 1)).toMatchObject({ n: i + 1, skin, hair, top, longHair: i % 2 === 1 }));
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => personLook(n).name)).toEqual(["Man 1", "Woman 1", "Man 2", "Woman 2", "Man 3", "Woman 3", "Man 4", "Woman 4"]);
    // A person without a choice is person-1.
    expect(faceOf([], newMember("human"))).toMatchObject({ kind: "person", id: "person-1" });
    expect(faceOf([], newMember("human", { avatar: "person-6" }))).toMatchObject({ kind: "person", id: "person-6", look: { hair: "#8A3B1E", longHair: true } });
  });

  it("keeps a person's photo as a small JPEG in the team file, and removes it with the choice", () => {
    const photo = jpeg(2000);
    expect(photoBytes(photo)).toBe(2000);
    expect(photoBytes(jpeg(2999))).toBe(2999);
    expect([validPhoto(jpeg(PHOTO_MAX_BYTES)), validPhoto(jpeg(PHOTO_MAX_BYTES + 1)), validPhoto("data:image/png;base64,AAAA"), validPhoto("data:image/jpeg;base64,"), validPhoto("data:image/jpeg;base64,<svg>"), validPhoto(7)])
      .toEqual([true, false, false, false, false, false]);
    const sam = newMember("human", { name: "Sam", avatar: "photo", photo });
    const saved = applyOp(emptyTeam(), { type: "member.save", member: sam });
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.team.members[0]).toMatchObject({ avatar: "photo", photo });
    expect(faceOf(saved.team.members, saved.team.members[0])).toEqual({ kind: "photo", id: "photo", url: photo });
    expect(parseTeam(serializeTeam(saved.team)).members[0].photo).toBe(photo);
    // Removed: nothing about it is left.
    const { avatar: _a, photo: _p, ...plain } = saved.team.members[0];
    const removed = applyOp(saved.team, { type: "member.save", member: plain });
    expect(removed.ok && ("photo" in removed.team.members[0] || "avatar" in removed.team.members[0])).toBe(false);
    // A photo that is too large, not a JPEG, or on an agent is not kept; `photo` without one is no choice.
    const big = readTeam({ ...JSON.parse(serializeTeam(saved.team)), members: [{ ...saved.team.members[0], photo: jpeg(PHOTO_MAX_BYTES + 1) }] });
    expect("photo" in big.members[0]).toBe(false);
    expect(faceOf(big.members, big.members[0]).id).toBe("person-1");
    const bot = applyOp(emptyTeam(), { type: "member.save", member: newMember("agent", { name: "Atlas", photo }) });
    expect(bot.ok && "photo" in bot.team.members[0]).toBe(false);
  });

  it("crops a picture to the square in its middle, and lowers the quality until the JPEG fits", () => {
    expect(squareCrop(400, 300)).toEqual({ x: 50, y: 0, side: 300 });
    expect(squareCrop(300, 401)).toEqual({ x: 0, y: 50, side: 300 });
    expect(squareCrop(160, 160)).toEqual({ x: 0, y: 0, side: 160 });
    const asked: number[] = [];
    const fitted = fitPhoto((q) => { asked.push(q); return jpeg(Math.round(q * 50_000)); });
    expect(asked).toEqual([0.9, 0.8, 0.7, 0.6]);
    expect(photoBytes(fitted)).toBe(30_000);
    expect(fitPhoto(() => jpeg(40_000))).toBeNull();
  });
});
