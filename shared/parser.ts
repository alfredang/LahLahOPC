// Turns a typed phrase into a to-do or an appointment. A port of the phone apps' SmartParser:
// plain rules, no AI and no network, so the same words always give the same date.
import type { Kind } from "./types";

export interface ParsedEntry {
  title: string;
  kind: Kind;
  date: number | null;
}

const appointmentCues = new Set(
  "meeting meet appointment appt call lunch dinner breakfast interview flight doctor dentist visit session class event reservation booking conference standup sync demo presentation party pickup drop".split(" "),
);
const taskCues = new Set(
  "buy remember remind todo task finish complete submit email text read write pay clean wash fix review send get pick order renew check deadline due".split(" "),
);
const leadingFiller = [
  "add a new", "add new", "add a", "add an", "add", "create a", "create an", "create", "please", "can you",
  "i need to", "i have to", "i want to", "remind me to", "reminder to", "remind me", "note to",
  "schedule a", "schedule an", "schedule", "set up a", "set up", "make a", "to",
];

const months = "january february march april may june july august september october november december".split(" ");
const weekdays = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const alt = (names: string[]) => names.map((n) => (n.length > 3 ? `${n.slice(0, 3)}(?:${n.slice(3)})?` : n)).join("|");
const M = alt(months).replace("sep(?:tember)?", "sep(?:t(?:ember)?)?");
const W = weekdays.map((n) => (n === "tuesday" ? "tue(?:s(?:day)?)?" : n === "thursday" ? "thu(?:rs?(?:day)?)?" : `${n.slice(0, 3)}(?:${n.slice(3)})?`)).join("|");

const re = {
  relative: /\b(day after tomorrow|tomorrow|tonight|today|this evening|this afternoon|this morning|next week)\b/i,
  inSpan: /\bin\s+(\d{1,3}|an?|one|two|three)\s+(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/i,
  monthDay: new RegExp(`\\b(?:on\\s+)?(${M})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b(?!:)`, "i"),
  dayMonth: new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${M})(?:,?\\s+(20\\d{2}))?\\b(?!:)`, "i"),
  // Day first, as in Singapore. "24/7" alone means round the clock; "on 24/7" is 24 July.
  numeric: /\b(?:on\s+|(?!24\/7\b(?!\/)))(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/i,
  weekday: new RegExp(`\\b(?:on\\s+)?(?:(?:next|this)\\s+)?(${W})\\b`, "i"),
  clock: /\b(?:at\s+)?(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/i,
  named: /\b(?:at\s+)?(noon|midnight)\b/i,
  h24: /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/,
  bareHour: /\bat\s+(\d{1,2})\b(?![:/])/i,
};

interface Detection {
  date: Date;
  ranges: [number, number][];
  hasTime: boolean;
}

/** A real calendar day, or null (30 Feb). Without a year, a day already past means next year. */
function dayOf(year: number | null, month: number, day: number, now: Date): Date | null {
  const make = (y: number) => {
    const d = new Date(y, month, day);
    return d.getMonth() === month && d.getDate() === day ? d : null;
  };
  if (year !== null) return make(year);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const d = make(now.getFullYear());
  return d && d >= today ? d : make(now.getFullYear() + 1);
}

export function detectDate(text: string, now = new Date()): Detection | null {
  const ranges: [number, number][] = [];
  const take = (m: RegExpExecArray) => ranges.push([m.index, m.index + m[0].length]);
  const span = re.inSpan.exec(text);
  if (span) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3 }[span[1].toLowerCase()] ?? Number(span[1]);
    const unit = span[2].toLowerCase();
    if (/^(min|h)/.test(unit)) {
      take(span);
      const d = new Date(now.getTime() + n * (unit.startsWith("m") ? 60_000 : 3_600_000));
      d.setSeconds(0, 0);
      return { date: d, ranges, hasTime: true };
    }
  }

  let day: Date | null = null;
  let evening = false;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  let m: RegExpExecArray | null;
  if (span) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3 }[span[1].toLowerCase()] ?? Number(span[1]);
    day = plus(span[2].toLowerCase().startsWith("w") ? n * 7 : n);
    take(span);
  } else if ((m = re.relative.exec(text))) {
    const word = m[1].toLowerCase();
    day = plus({ tomorrow: 1, "day after tomorrow": 2, "next week": 7 }[word] ?? 0);
    evening = word === "tonight" || word === "this evening";
    take(m);
  } else if ((m = re.monthDay.exec(text)) && (day = dayOf(m[3] ? Number(m[3]) : null, monthIndex(m[1]), Number(m[2]), now))) {
    take(m);
  } else if ((m = re.dayMonth.exec(text)) && (day = dayOf(m[3] ? Number(m[3]) : null, monthIndex(m[2]), Number(m[1]), now))) {
    take(m);
  } else if ((m = re.numeric.exec(text)) && Number(m[2]) >= 1 && Number(m[2]) <= 12 &&
    (day = dayOf(m[3] ? Number(m[3]) + (m[3].length === 2 ? 2000 : 0) : null, Number(m[2]) - 1, Number(m[1]), now))) {
    take(m);
  } else if ((m = re.weekday.exec(text))) {
    const target = weekdays.findIndex((w) => w.startsWith(m![1].toLowerCase().slice(0, 3)));
    day = plus((target - now.getDay() + 7) % 7 || 7); // "friday" on a Friday is the next one
    take(m);
  }

  let time: [number, number] | null = null;
  if ((m = re.clock.exec(text))) {
    time = [(Number(m[1]) % 12) + (m[3].toLowerCase().startsWith("p") ? 12 : 0), Number(m[2] ?? 0)];
    take(m);
  } else if ((m = re.named.exec(text))) {
    time = [m[1].toLowerCase() === "noon" ? 12 : 0, 0];
    take(m);
  } else if ((m = re.h24.exec(text))) {
    time = [Number(m[1]), Number(m[2])];
    take(m);
  } else if ((m = re.bareHour.exec(text)) && Number(m[1]) >= 1 && Number(m[1]) <= 23) {
    const h = Number(m[1]);
    time = [h <= 7 ? h + 12 : h, 0]; // "at 5" is nearly always the afternoon
    if (evening && h < 12) time[0] = h + 12;
    take(m);
  }
  if (!day && !time) return null;

  const date = new Date(day ?? today);
  if (time) date.setHours(time[0], time[1]);
  else date.setHours(evening ? 20 : 9);
  if (!day && date < now) date.setDate(date.getDate() + 1); // "at 7am" typed in the evening
  return { date, ranges, hasTime: time !== null || evening };
}

const monthIndex = (name: string) => months.findIndex((x) => x.startsWith(name.toLowerCase().slice(0, 3)));

function cleanTitle(input: string): string {
  let s = input.replace(/\s+/g, " ").trim();
  for (let again = true; again; ) {
    again = false;
    for (const f of leadingFiller) {
      if (s.toLowerCase() === f || s.toLowerCase().startsWith(f + " ")) {
        s = s.slice(f.length).trim();
        again = true;
        break;
      }
    }
  }
  let before;
  do {
    before = s;
    s = s.replace(/(?:\s+(?:at|on|by|for|to|the|a|from)|\s*[-,:;])$/i, "").replace(/^[-,:;\s]+/, "").trim();
  } while (s !== before);
  return s;
}

export function parseEntry(raw: string, now = new Date()): ParsedEntry | null {
  const text = raw.trim();
  if (!text) return null;
  const found = detectDate(text, now);
  let rest = text;
  for (const [a, b] of [...(found?.ranges ?? [])].sort((x, y) => y[0] - x[0])) rest = `${rest.slice(0, a)} ${rest.slice(b)}`;
  const words = text.toLowerCase().split(/[^a-z]+/);
  const firstWords = cleanTitle(rest).toLowerCase().split(/[^a-z]+/);
  let kind: Kind;
  if (taskCues.has(firstWords[0])) kind = "task"; // "Pay rent by 5pm Friday" is a to-do with a due time
  else if (found?.hasTime || words.some((w) => appointmentCues.has(w))) kind = "appointment";
  else if (words.some((w) => taskCues.has(w))) kind = "task";
  else kind = found ? "appointment" : "task";

  let date = found?.date.getTime() ?? null;
  if (kind === "appointment" && date === null) {
    const d = new Date(now);
    d.setHours(d.getHours() + 1, 0, 0, 0); // next top of the hour
    date = d.getTime();
  }
  const title = cleanTitle(rest) || text;
  return { title: title[0].toUpperCase() + title.slice(1), kind, date };
}
