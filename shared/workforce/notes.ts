// CEO Notes (spec section 25): the CEO's own sticky notes on a board. Never part of a prompt, and no agent tool touches them.
import { CEO_NOTE_MAX, cut, type CeoNote, type NoteColor } from "./types";

/** The six colours of a note. Yellow is the default and is left out of the file. */
export const NOTE_COLORS: Record<NoteColor, string> = { yellow: "#FFF176", pink: "#FF9EC7", blue: "#90CAF9", green: "#A5E8B0", orange: "#FFCC80", purple: "#CE93D8" };
export const NOTE_COLOR_NAMES = Object.keys(NOTE_COLORS) as NoteColor[];
/** A note is 200 by 170 points. Without a place it stands on a grid: 4 across, 220 apart across and 190 down, from (20, 20). */
export const NOTE_W = 200, NOTE_H = 170, GRID_ACROSS = 4, GRID_X = 220, GRID_Y = 190, GRID_START = 20;
export interface Place { x: number; y: number }

export const gridPlace = (i: number): Place => ({ x: GRID_START + GRID_X * (i % GRID_ACROSS), y: GRID_START + GRID_Y * Math.floor(i / GRID_ACROSS) });
const covers = (a: Place, b: Place) => Math.abs(a.x - b.x) < NOTE_W && Math.abs(a.y - b.y) < NOTE_H;
const placed = (n: CeoNote): Place | null => (typeof n.x === "number" && typeof n.y === "number" ? { x: n.x, y: n.y } : null);

/**
 * Where every note is, by id. A note that was moved is where it was put. The others stand on the grid in the order of
 * the list, each on the first grid place that no note covers.
 */
export function notePlaces(notes: CeoNote[]): Map<string, Place> {
  const out = new Map<string, Place>();
  const taken: Place[] = [];
  for (const n of notes) { const p = placed(n); if (p) { out.set(n.id, p); taken.push(p); } }
  let next = 0;
  for (const n of notes) {
    if (out.has(n.id)) continue;
    while (taken.some((t) => covers(t, gridPlace(next)))) next++;
    const p = gridPlace(next++);
    out.set(n.id, p);
    taken.push(p);
  }
  return out;
}
/** The place a new note gets: the first grid place that no note covers. */
export function newNotePlace(notes: CeoNote[]): Place {
  const taken = [...notePlaces(notes).values()];
  let i = 0;
  while (taken.some((t) => covers(t, gridPlace(i)))) i++;
  return gridPlace(i);
}
/** The size of the board: it holds every note, with room to drop one beside the last. */
export function boardSize(notes: CeoNote[]): { width: number; height: number } {
  const all = [...notePlaces(notes).values()];
  return { width: Math.max(0, ...all.map((p) => p.x + NOTE_W)) + GRID_START, height: Math.max(0, ...all.map((p) => p.y + NOTE_H)) + GRID_START };
}

export const cleanCeoNote = (text: unknown) => cut(typeof text === "string" ? text.trim() : "", CEO_NOTE_MAX);
const point = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null);
/** As it is stored: yellow and a place that was never set are left out, and a pin of an older app is dropped. */
export function tidyCeoNote(n: CeoNote & { pinned?: unknown }): CeoNote {
  const { color, x, y, pinned: _pinned, ...rest } = n;
  const px = point(x), py = point(y);
  return { ...rest, text: cleanCeoNote(n.text), ...(color && color !== "yellow" && color in NOTE_COLORS ? { color } : {}), ...(px !== null && py !== null ? { x: px, y: py } : {}) };
}
/** The ids of the notes that have every word of the search. With no search, all of them. */
export function matchingNotes(notes: CeoNote[], query: string): Set<string> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return new Set(notes.filter((n) => words.every((w) => n.text.toLowerCase().includes(w))).map((n) => n.id));
}
