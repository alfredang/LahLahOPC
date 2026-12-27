// Connectors that are programs on this computer. The team file holds only `mac://<name>` (the scheme every
// LahLah app knows as "runs on a computer", Windows included). The command itself is kept on this device and
// is only ever one the person chose or typed here, so a team file cannot bring a command along.
export const PROGRAM_SCHEME = "mac://";
export const isProgram = (url: string) => /^mac:\/\/[a-z0-9_-]{1,64}$/i.test(url);

/** `NAME=value`, one per line. */
export function parseEnv(text: string): Record<string, string> {
  const pairs = text.split(/\r?\n/).map((line) => /^\s*([A-Za-z_]\w*)\s*=(.*)$/.exec(line)).filter((m) => m !== null);
  return Object.fromEntries(pairs.map((m) => [m[1], m[2].trim()]));
}

/** A typed command line as its parts. Quotes keep spaces together, `NAME=value` in front is a setting; no shell reads it. */
export function parseCommand(line: string): { env: Record<string, string>; argv: string[] } {
  const parts: string[] = [];
  let current = "", quote = "", open = false;
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = "";
      else current += c;
    } else if (c === '"' || c === "'") [quote, open] = [c, true];
    else if (/\s/.test(c)) {
      if (open || current) parts.push(current);
      [current, open] = ["", false];
    } else current += c;
  }
  if (open || current) parts.push(current);
  let n = 0;
  while (n < parts.length && /^[A-Za-z_]\w*=/.test(parts[n])) n++;
  return { env: parseEnv(parts.slice(0, n).join("\n")), argv: parts.slice(n) };
}
