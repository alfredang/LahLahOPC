// Schedules (spec section 1): cron parsing, the next run time, and whether a schedule is due.
// All clock arithmetic is done in a named time zone so the rules can be tested in a fixed one.
import type { Member, Schedule } from "./types";

const MINUTE = 60_000;
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** `2026-12-02T12:00:00`: a time on the clock of `zone`, without the zone. */
export const clockTime = (d: Date, zone = localZone()) => d.toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T");
/** `2026-12-02`. */
export const clockDay = (d: Date, zone = localZone()) => clockTime(d, zone).slice(0, 10);

interface Wall { y: number; mo: number; d: number; h: number; mi: number }

const formats = new Map<string, Intl.DateTimeFormat>();
/** The minute on the clock of `zone`. */
export function clockOf(t: number, zone: string): Wall {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    formats.set(zone, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(t)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute };
}

/** The instant a wall-clock minute happens in `zone`, or null when the clock skips it (daylight saving). */
export function instant(w: Wall, zone: string): number | null {
  const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi);
  // The zone's offset at the guess, then once more in case the guess lands across a clock change.
  let t = asUtc;
  for (let i = 0; i < 3; i++) {
    const seen = clockOf(t, zone);
    const diff = Date.UTC(seen.y, seen.mo - 1, seen.d, seen.h, seen.mi) - asUtc;
    if (diff === 0) return t;
    t -= diff;
  }
  return null;
}

/** A calendar day moved by `n` days; weekday is ISO (Monday = 1 … Sunday = 7). */
function dayPlus(w: Wall, n: number) {
  const d = new Date(Date.UTC(w.y, w.mo - 1, w.d + n));
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), iso: d.getUTCDay() || 7 };
}

export function parseTime(time: string): { h: number; mi: number } | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  return m ? { h: Number(m[1]), mi: Number(m[2]) } : null;
}

export interface Cron { minutes: Set<number>; hours: Set<number>; days: Set<number>; months: Set<number>; weekdays: Set<number>; anyDay: boolean; anyWeekday: boolean }

function field(text: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^(\*|\d+(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    if (step < 1) return null;
    let from = min, to = max;
    if (m[1] !== "*") {
      from = parseInt(m[1], 10);
      // "5/15" is not in the spec (steps are */n and a-b/n), so a step needs a star or a range.
      if (m[2] === undefined && m[3] !== undefined) return null;
      to = m[2] === undefined ? from : Number(m[2]);
    }
    if (from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return out;
}

/** Five fields "m h dom mon dow". Null when the text is not a cron line this app supports. */
export function parseCron(text: string): Cron | null {
  const f = text.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const minutes = field(f[0], 0, 59), hours = field(f[1], 0, 23), days = field(f[2], 1, 31), months = field(f[3], 1, 12), dow = field(f[4], 0, 7);
  if (!minutes || !hours || !days || !months || !dow) return null;
  // 0 and 7 are both Sunday; inside the app weekdays are ISO, Sunday = 7.
  const weekdays = new Set([...dow].map((n) => (n === 0 ? 7 : n)));
  return { minutes, hours, days, months, weekdays, anyDay: f[2] === "*", anyWeekday: f[4] === "*" };
}

function cronDay(c: Cron, day: { mo: number; d: number; iso: number }): boolean {
  if (!c.months.has(day.mo)) return false;
  const dom = c.days.has(day.d), dow = c.weekdays.has(day.iso);
  // Both restricted: either may match. Otherwise the restricted one decides (a star always matches).
  return !c.anyDay && !c.anyWeekday ? dom || dow : dom && dow;
}

/** What is wrong with a schedule, or null. */
export function scheduleProblem(s: Schedule): string | null {
  if (!s.prompt.trim()) return "say what the agent should do.";
  if (s.kind === "interval") return Number.isInteger(s.everyMinutes) && s.everyMinutes >= 5 && s.everyMinutes <= 10080 ? null : "the interval must be 5 to 10080 minutes.";
  if (s.kind === "cron") return parseCron(s.cron) ? null : "the cron line must be five fields (minute hour day month weekday) using numbers, *, lists, ranges and steps.";
  if (!parseTime(s.time)) return "the time must be HH:mm in 24-hour time.";
  if (s.kind === "weekly" && s.weekdays.length === 0) return "pick at least one weekday.";
  return null;
}

const DAY_NAMES = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** One line for lists: "Daily at 07:00", "Mon, Wed at 09:30", "Every 60 min", "Cron 0 9 * * 1-5". */
const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hm = (h: number, m: number) => `${h}:${String(m).padStart(2, "0")}`;
const every = (n: number, unit: string) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);
const onDays = (days: number[], at: string) => {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 0) return `No days at ${at}`;
  if (d.length === 7) return `Every day at ${at}`;
  if (d.join() === "1,2,3,4,5") return `Monday to Friday at ${at}`;
  return d.length === 1 ? `Every ${DAYS[d[0]]} at ${at}` : `${d.map((n) => DAYS[n]).join(", ")} at ${at}`;
};
/** Five cron fields in words (spec section 27); what the rule does not cover is said as it is written. */
export function cronWords(cron: string): string {
  const f = cron.trim().split(/\s+/);
  const asIs = `At ${cron.trim()}`;
  if (f.length !== 5) return asIs;
  const [min, hour, dom, mon, dow] = f;
  const num = (v: string, max: number) => (/^\d+$/.test(v) && Number(v) <= max ? Number(v) : null);
  if (mon !== "*") return asIs;
  if (dom === "*" && dow === "*") {
    const step = /^\*\/(\d+)$/.exec(min);
    if (step && hour === "*") return every(Number(step[1]), "minute");
    const hours = /^\*\/(\d+)$/.exec(hour);
    if (hours && min === "0") return every(Number(hours[1]), "hour");
  }
  // One hour, or a list of them: 9:00, 12:00 and 15:00.
  const m = num(min, 59), hs = hour.split(",").map((v) => num(v, 23));
  if (m === null || hs.some((h) => h === null)) return asIs;
  const times = hs.map((h) => hm(h!, m));
  const at = times.length === 1 ? times[0] : `${times.slice(0, -1).join(", ")} and ${times.at(-1)}`;
  if (dom === "*" && dow === "*") return `Every day at ${at}`;
  if (dom === "*") {
    if (dow === "1-5") return `Monday to Friday at ${at}`;
    const d = num(dow, 7);
    return d === null ? asIs : `Every ${DAYS[d === 0 ? 7 : d]} at ${at}`;
  }
  const day = num(dom, 31);
  return dow === "*" && day ? `On day ${day} of every month at ${at}` : asIs;
}
/** The times of a job in words, for the Trigger box of its workflow. */
export function scheduleWords(s: Schedule): string {
  const [h, m] = (s.time || "0:0").split(":").map(Number);
  const at = hm(h || 0, m || 0);
  switch (s.kind) {
    case "interval": return s.everyMinutes % 60 === 0 ? every(s.everyMinutes / 60, "hour") : every(s.everyMinutes, "minute");
    case "daily": return `Every day at ${at}`;
    case "weekly": return onDays(s.weekdays, at);
    case "cron": return cronWords(s.cron);
  }
}
export function scheduleSummary(s: Schedule): string {
  switch (s.kind) {
    case "interval": return `Every ${s.everyMinutes} min`;
    case "daily": return `Daily at ${s.time}`;
    case "weekly": return `${[...s.weekdays].sort().map((n) => DAY_NAMES[n]).join(", ") || "No days"} at ${s.time}`;
    case "cron": return `Cron ${s.cron}`;
  }
}

/** The first time strictly after `after` that the schedule runs, or null when it never does. */
export function nextRun(s: Schedule, after: Date, zone: string = localZone()): Date | null {
  const from = after.getTime();
  if (s.kind === "interval") {
    if (!(s.everyMinutes >= 1)) return null;
    const last = s.lastRunAt ? Date.parse(s.lastRunAt) : NaN;
    const base = Number.isFinite(last) ? last : from;
    return new Date(Math.max(base + s.everyMinutes * MINUTE, from));
  }
  const today = clockOf(from, zone);
  if (s.kind === "daily" || s.kind === "weekly") {
    const at = parseTime(s.time);
    if (!at || (s.kind === "weekly" && s.weekdays.length === 0)) return null;
    for (let n = 0; n <= 8; n++) {
      const day = dayPlus(today, n);
      if (s.kind === "weekly" && !s.weekdays.includes(day.iso)) continue;
      const t = instant({ ...day, ...at }, zone);
      if (t !== null && t > from) return new Date(t);
    }
    return null;
  }
  const c = parseCron(s.cron);
  if (!c) return null;
  const hours = [...c.hours].sort((a, b) => a - b), minutes = [...c.minutes].sort((a, b) => a - b);
  // Eight years covers "0 0 29 2 *" across a skipped leap year.
  for (let n = 0; n <= 366 * 8; n++) {
    const day = dayPlus(today, n);
    if (!cronDay(c, day)) continue;
    for (const h of hours) {
      for (const mi of minutes) {
        const t = instant({ ...day, h, mi }, zone);
        if (t !== null && t > from) return new Date(t);
      }
    }
  }
  return null;
}

/** The first run after the later of the last run and the moment this computer first saw the job; it may be in the past. */
export function owedRun(s: Schedule, firstSeen: Date, zone: string = localZone()): Date | null {
  const last = s.lastRunAt ? Date.parse(s.lastRunAt) : NaN;
  return nextRun({ ...s, lastRunAt: null }, new Date(Math.max(Number.isFinite(last) ? last : 0, firstSeen.getTime())), zone);
}

/**
 * Due: the schedule is on, its member is an enabled agent, and its next run has arrived, counted from the
 * last run or from when this PC first saw the schedule as it is now, whichever is later. Missed runs collapse into one.
 */
export function isDue(s: Schedule, member: Member, firstSeen: Date, now: Date, zone: string = localZone()): boolean {
  if (!s.enabled || !member.enabled || member.kind !== "agent" || scheduleProblem(s)) return false;
  const next = owedRun(s, firstSeen, zone);
  return next !== null && next.getTime() <= now.getTime();
}
