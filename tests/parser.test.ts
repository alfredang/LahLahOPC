import { describe, expect, it } from "vitest";
import { parseEntry } from "../shared/parser";

// Thursday 24 December 2026, 10:30
const now = new Date(2026, 11, 24, 10, 30);
const at = (y: number, m: number, d: number, h = 9, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("parseEntry", () => {
  it.each<[string, string, string, number | null]>([
    ["Lunch with Sam tomorrow at 1pm", "Lunch with Sam", "appointment", at(2026, 12, 25, 13)],
    ["Buy groceries", "Buy groceries", "task", null],
    ["Submit report friday", "Submit report", "task", at(2026, 12, 25)],
    ["Pay rent by 5pm Friday", "Pay rent", "task", at(2026, 12, 25, 17)],
    ["remind me to call mum at 7am", "Call mum", "appointment", at(2026, 12, 25, 7)],
    ["Meeting on 12/7", "Meeting", "appointment", at(2027, 7, 12)],
    ["Dentist 3 January 2027 at 15:30", "Dentist", "appointment", at(2027, 1, 3, 15, 30)],
    ["Dentist Jan 3 at 9.15am", "Dentist", "appointment", at(2027, 1, 3, 9, 15)],
    ["Dinner tonight at 8", "Dinner", "appointment", at(2026, 12, 24, 20)],
    ["Movie tonight", "Movie", "appointment", at(2026, 12, 24, 20)],
    ["Standup on Thursday at noon", "Standup", "appointment", at(2026, 12, 31, 12)],
    ["Call Ben in 2 hours", "Call Ben", "appointment", at(2026, 12, 24, 12, 30)],
    ["Renew passport in 3 weeks", "Renew passport", "task", at(2027, 1, 14)],
    ["Team meeting", "Team meeting", "appointment", at(2026, 12, 24, 11)],
    ["Flight at midnight 1 Jan", "Flight", "appointment", at(2027, 1, 1, 0)],
    ["Order 12 chairs", "Order 12 chairs", "task", null],
    ["Buy ticket for 30 Feb", "Buy ticket for 30 Feb", "task", null],
    ["Check the 24/7 support plan", "Check the 24/7 support plan", "task", null],
    ["Dentist on 24/7", "Dentist", "appointment", at(2027, 7, 24)],
    ["Email the marching band", "Email the marching band", "task", null],
  ])("%s", (text, title, kind, date) => {
    expect(parseEntry(text, now)).toEqual({ title, kind, date });
  });

  it("ignores empty text and never returns an empty title", () => {
    expect(parseEntry("   ", now)).toBeNull();
    expect(parseEntry("tomorrow at 3pm", now)?.title).toBe("Tomorrow at 3pm");
  });
});
