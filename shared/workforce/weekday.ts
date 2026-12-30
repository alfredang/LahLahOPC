// The weekdays of a report (spec section 39). A model knows the date from the mail and works out the weekday itself, at times for the wrong year.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

const W = "(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)";
const M = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const D = "([0-9]{1,2})(?:st|nd|rd|th)?", Y = "(?:,? (20[0-9]{2}))?";
/** `Mon 5 Jan 2027`, `Mon, Jan 5` and `5 Jan (Mon)`. */
const PATTERN = new RegExp(`\\b${W}[.,]? \\(?${D} ${M}${Y}\\b|\\b${W}[.,]? \\(?${M} ${D}${Y}\\b|\\b${D} ${M}${Y} \\(${W}\\)`, "g");

function weekdayOf(day: number, month: number, year: number | undefined, at: number): string | null {
  const now = new Date(at).getUTCFullYear();
  if (year !== undefined && Math.abs(year - now) > 2) return null;
  const far = (d: number) => Math.abs(d - at);
  const [date] = (year === undefined ? [now - 1, now, now + 1] : [year]).map((y) => new Date(Date.UTC(y, month, day)))
    .filter((d) => d.getUTCDate() === day && d.getUTCMonth() === month).map((d) => d.getTime()).sort((a, b) => far(a) - far(b));
  return date === undefined || (year === undefined && far(date) > 100 * DAY_MS) ? null : DAYS[new Date(date).getUTCDay()];
}
/** Inside double quotes on its line: somebody else's words. */
function isQuoted(before: string): boolean {
  const line = before.split(/\r?\n/).pop()!;
  return line.lastIndexOf("\u201C") > line.lastIndexOf("\u201D") || line.split('"').length % 2 === 0;
}
/** A weekday that does not fit the date beside it is put right; the date stays. */
export function rightWeekdays(text: string, at: string | number): string {
  const time = typeof at === "number" ? at : Date.parse(at);
  if (Number.isNaN(time)) return text;
  return text.replace(PATTERN, (all: string, w1, d1, m1, y1, w2, m2, d2, y2, d3, m3, y3, w3, offset: number) => {
    const word: string = w1 ?? w2 ?? w3, year = y1 ?? y2 ?? y3;
    const right = weekdayOf(Number(d1 ?? d2 ?? d3), MONTHS.indexOf((m1 ?? m2 ?? m3).slice(0, 3)), year && Number(year), time);
    if (!right || word.startsWith(right.slice(0, 3)) || isQuoted(text.slice(0, offset))) return all;
    const put = word.endsWith("day") ? right : right.slice(0, 3), start = w3 ? all.length - word.length - 1 : 0;
    return all.slice(0, start) + put + all.slice(start + word.length);
  });
}

/** What goes with a job's instructions: today and the next Mondays. */
export function weekdayRule(now: Date): string {
  const said = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const next = ((8 - now.getDay()) % 7) || 7;
  const mondays = Array.from({ length: 10 }, (_, i) => said(new Date(now.getFullYear(), now.getMonth(), now.getDate() + next + i * 7)));
  return `Today is ${DAYS[now.getDay()]} ${said(now)} ${now.getFullYear()}. The next Mondays are ${mondays.join(", ")}. Check the weekday of every date you write against them. When a mail or a page gives a weekday and a date that do not fit, say so and cite it in double quotes.`;
}
