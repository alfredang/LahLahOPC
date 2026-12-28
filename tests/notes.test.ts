// Spec section 25: CEO Notes as a board of sticky notes.
import { describe, expect, it } from "vitest";
import { NOTE_COLORS, boardSize, gridPlace, matchingNotes, newNotePlace, notePlaces } from "../shared/workforce/notes";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import { systemPrompt } from "../shared/workforce/prompt";
import { emptyTeam, newMember, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import { CEO_NOTES_MAX, type CeoNote, type Team } from "../shared/workforce/types";

const sam = newMember("human", { name: "Sam", role: "Owner" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: sam.id });
const base = (): Team => ({ ...emptyTeam(), members: [sam, atlas] });
const apply = (team: Team, ...ops: TeamOp[]): Team => ops.reduce((t, op) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; }, team);
const note = (id: string, more: Partial<CeoNote> = {}): CeoNote => ({ id, text: `Note ${id}`, at: "2026-12-28T01:00:00.000Z", ...more });
const at = (notes: CeoNote[]) => notes.map((n) => { const p = notePlaces(notes).get(n.id)!; return [p.x, p.y]; });

describe("spec section 25: CEO Notes, a board of sticky notes", () => {
  it("has the six colours of the spec", () => {
    expect(NOTE_COLORS).toEqual({ yellow: "#FFF176", pink: "#FF9EC7", blue: "#90CAF9", green: "#A5E8B0", orange: "#FFCC80", purple: "#CE93D8" });
  });

  it("test vector: a team file without ceoNotes is written exactly as before; a yellow note that was never moved is id, text and at", () => {
    const text = serializeTeam(base());
    expect(text).not.toContain("ceoNotes");
    expect(serializeTeam(readTeam({ ...JSON.parse(text), ceoNotes: [] }))).toBe(text);
    const team = apply(base(), { type: "note.save", note: { id: "n1", text: " Call the landlord " } });
    // A note made here is given its place at once, so the older notes do not shift; one read without a place stays as it is.
    expect(team.ceoNotes![0]).toMatchObject({ id: "n1", x: 20, y: 20 });
    const plain = readTeam({ ...JSON.parse(text), ceoNotes: [{ id: "n0", text: "Old", at: "2026-12-28T01:00:00.000Z" }] });
    expect(Object.keys(JSON.parse(serializeTeam(plain)).ceoNotes[0])).toEqual(["id", "text", "at"]);
    // Test vector: with notes at (20, 20) and (240, 20), a new note gets (460, 20).
    const three = apply(apply(apply(plain, { type: "note.move", id: "n0", x: 20, y: 20 }), { type: "note.save", note: { id: "n2", text: "Two" } }), { type: "note.save", note: { id: "n3", text: "Three" } });
    expect(three.ceoNotes!.map((n) => [n.id, n.x, n.y])).toEqual([["n3", 460, 20], ["n2", 240, 20], ["n0", 20, 20]]);
    expect(team.ceoNotes![0].text).toBe("Call the landlord");
    // Yellow said out loud, half a place and a pin of an older file are left out; the rest is kept.
    const read = readTeam({ ...JSON.parse(text), ceoNotes: [
      { id: "a", text: "A", at: "2026-12-28T01:00:00.000Z", color: "yellow", x: 40, pinned: true },
      { id: "b", text: "B", at: "2026-12-28T01:00:00.000Z", color: "pink", x: 240.4, y: -5, later: 1 },
      { id: "c", text: "C", at: "2026-12-28T01:00:00.000Z", color: "teal" }, { id: "a", text: "Twice" }, { text: "No id" }, "x",
    ] });
    expect(read.ceoNotes).toEqual([
      { id: "a", text: "A", at: "2026-12-28T01:00:00.000Z" },
      { id: "b", text: "B", at: "2026-12-28T01:00:00.000Z", color: "pink", x: 240, y: 0, later: 1 },
      { id: "c", text: "C", at: "2026-12-28T01:00:00.000Z" },
    ]);
    expect(serializeTeam(parseTeam(serializeTeam(read)))).toBe(serializeTeam(read));
  });

  it("test vector: three notes without places stand at (20, 20), (240, 20) and (460, 20); the fifth at (20, 210)", () => {
    const five = ["a", "b", "c", "d", "e"].map((id) => note(id));
    expect(at(five.slice(0, 3))).toEqual([[20, 20], [240, 20], [460, 20]]);
    expect(at(five)[3]).toEqual([680, 20]);
    expect(at(five)[4]).toEqual([20, 210]);
    expect(gridPlace(4)).toEqual({ x: 20, y: 210 });
  });

  it("test vector: with notes at (20, 20) and (240, 20), a new note gets (460, 20)", () => {
    const two = [note("a", { x: 20, y: 20 }), note("b", { x: 240, y: 20 })];
    expect(newNotePlace(two)).toEqual({ x: 460, y: 20 });
    const team = apply({ ...base(), ceoNotes: two }, { type: "note.save", note: { id: "n", text: "" } });
    expect(team.ceoNotes!.map((n) => n.id)).toEqual(["n", "a", "b"]);
    expect(notePlaces(team.ceoNotes!).get("n")).toEqual({ x: 460, y: 20 });
    // A note dragged half over a grid place covers it; one beside it does not.
    expect(newNotePlace([note("a", { x: 100, y: 100 })])).toEqual({ x: 460, y: 20 });
    expect(newNotePlace([note("a", { x: 220, y: 20 })])).toEqual({ x: 20, y: 20 });
    expect(newNotePlace([])).toEqual({ x: 20, y: 20 });
    expect(boardSize(two)).toEqual({ width: 460, height: 210 });
  });

  it("test vector: a prompt built for a company with CEO notes contains none of their text", () => {
    const team = apply(base(), { type: "note.save", note: { id: "n1", text: "Zanzibar is where I want the offsite" } }, { type: "note.color", id: "n1", color: "purple" });
    expect(systemPrompt(team, atlas, new Date())).not.toMatch(/Zanzibar|ceoNotes|purple/i);
  });

  it("a note is added first, edited where it is, coloured, moved, deleted and put back once", () => {
    let team = apply(base(), { type: "note.save", note: { id: "n1", text: "First" } }, { type: "note.save", note: { id: "n2", text: "" } });
    expect(team.ceoNotes!.map((n) => [n.id, n.text])).toEqual([["n2", ""], ["n1", "First"]]);
    team = apply(team, { type: "note.save", note: { id: "n2", text: "Second" } }, { type: "note.color", id: "n2", color: "green" }, { type: "note.move", id: "n2", x: 312.6, y: -40 });
    expect(team.ceoNotes![0]).toMatchObject({ id: "n2", text: "Second", color: "green", x: 313, y: 0 });
    team = apply(team, { type: "note.color", id: "n2", color: "yellow" });
    expect("color" in team.ceoNotes![0]).toBe(false);
    expect(applyOp(team, { type: "note.color", id: "n2", color: "teal" as never }).ok).toBe(false);
    expect(applyOp(team, { type: "note.move", id: "gone", x: 1, y: 1 })).toEqual({ ok: false, error: "That note no longer exists." });
    const gone = team.ceoNotes![0];
    team = apply(team, { type: "note.delete", id: "n2" });
    expect(team.ceoNotes!.map((n) => n.id)).toEqual(["n1"]);
    team = apply(team, { type: "note.restore", note: gone, index: 0 });
    expect(team.ceoNotes).toEqual([gone, team.ceoNotes![1]]);
    expect(apply(team, { type: "note.restore", note: gone, index: 0 }).ceoNotes!.length).toBe(2);
    team = apply(team, { type: "note.delete", id: "n1" }, { type: "note.delete", id: "n2" });
    expect("ceoNotes" in team).toBe(false);
    let many = base();
    for (let i = 0; i < CEO_NOTES_MAX; i++) many = apply(many, { type: "note.save", note: { id: `n${i}`, text: `Note ${i}` } });
    expect(applyOp(many, { type: "note.save", note: { id: "more", text: "One more" } }).ok).toBe(false);
    expect(apply(many, { type: "note.save", note: { id: "n3", text: "x".repeat(5000) } }).ceoNotes!.find((n) => n.id === "n3")!.text.length).toBe(4000);
  });

  it("a search says which notes match, and the others are dimmed", () => {
    const notes = [note("a", { text: "Old idea" }), note("b", { text: "New" }), note("c", { text: "An old\nPINNED thought" })];
    expect([...matchingNotes(notes, " OLD pinned ")]).toEqual(["c"]);
    expect(matchingNotes(notes, "").size).toBe(3);
  });
});
