// Tokens of the runs on this device, for the charts of an agent's page (spec section 61). Pure.
import type { Run } from "./types";

export const USAGE_DAYS = 14, USAGE_SLICES = 5, OTHERS = "Others";
export interface UsageDay { day: string; tokens: number }
export interface UsageSlice { id: string; name: string; tokens: number }

export const tokensOf = (run: Pick<Run, "tokensIn" | "tokensOut">) => (run.tokensIn ?? 0) + (run.tokensOut ?? 0);

const pad = (n: number) => String(n).padStart(2, "0");
/** The local day as `2026-12-31`. */
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysBack = (now: Date, back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);

/** The tokens of each of the last 14 days, today last. A run counts on the day it started. No member counts every agent. */
export function byDay(runs: Run[], member: string | null = null, now: Date = new Date()): UsageDay[] {
  const sums = new Map<string, number>();
  for (const run of runs) {
    if (member !== null && run.memberId !== member) continue;
    const key = dayKey(new Date(run.startedAt));
    sums.set(key, (sums.get(key) ?? 0) + tokensOf(run));
  }
  return Array.from({ length: USAGE_DAYS }, (_, i) => dayKey(daysBack(now, USAGE_DAYS - 1 - i))).map((day) => ({ day, tokens: sums.get(day) ?? 0 }));
}

/** The tokens of the last 14 days by agent, the largest first: the first five, and the rest as `Others`. */
export function byAgent(runs: Run[], nameOf: (memberId: string) => string, now: Date = new Date()): UsageSlice[] {
  const first = daysBack(now, USAGE_DAYS - 1).getTime();
  const sums = new Map<string, number>();
  for (const run of runs) if (new Date(run.startedAt).getTime() >= first && tokensOf(run) > 0) sums.set(run.memberId, (sums.get(run.memberId) ?? 0) + tokensOf(run));
  const sorted = [...sums].map(([id, tokens]) => ({ id, name: nameOf(id), tokens })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  if (sorted.length <= USAGE_SLICES) return sorted;
  return [...sorted.slice(0, USAGE_SLICES), { id: "", name: OTHERS, tokens: sorted.slice(USAGE_SLICES).reduce((sum, s) => sum + s.tokens, 0) }];
}

/** `999`, `1.2k`, `15k`, `1.2M`: one decimal below 10, none from 10 up, never rounded up. */
export function shortTokens(tokens: number): string {
  const cut = (value: number, unit: string) => (value < 10 ? (Math.floor(value * 10) / 10).toFixed(1) : String(Math.floor(value))) + unit;
  if (tokens < 1000) return String(Math.max(0, Math.floor(tokens)));
  return tokens < 1_000_000 ? cut(tokens / 1000, "k") : cut(tokens / 1_000_000, "M");
}

/** The line under the charts. */
export function usageTotal(days: UsageDay[]): string {
  const sum = days.reduce((total, d) => total + d.tokens, 0);
  return sum === 0 ? "No tokens counted yet." : `${shortTokens(sum)} tokens in ${USAGE_DAYS} days`;
}

/** What one provider reported over the calls of a run. */
export class UsageCount {
  tokensIn = 0;
  tokensOut = 0;
  reported = false;

  add(input: unknown, output: unknown): void {
    const whole = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
    this.tokensIn += whole(input);
    this.tokensOut += whole(output);
    this.reported = true;
  }
  /** Claude's `usage`: what was written to and read from the cache is input too. */
  addClaude(usage: unknown): void {
    if (!usage || typeof usage !== "object") return;
    const u = usage as Record<string, unknown>, n = (key: string) => (typeof u[key] === "number" ? (u[key] as number) : 0);
    this.add(n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens"), n("output_tokens"));
  }
  /** The `usage` of an OpenAI-style answer. Codex names the two as Claude does. */
  addOpenAI(usage: unknown): void {
    if (!usage || typeof usage !== "object") return;
    const u = usage as Record<string, unknown>;
    this.add(u.prompt_tokens ?? u.input_tokens, u.completion_tokens ?? u.output_tokens);
  }
  /** A run that reported nothing keeps neither. */
  keep(run: Pick<Run, "tokensIn" | "tokensOut">): void {
    if (!this.reported) return;
    run.tokensIn = this.tokensIn;
    run.tokensOut = this.tokensOut;
  }
}
