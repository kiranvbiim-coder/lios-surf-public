import { namesHidden } from "./accountNames";
import type { TurnTook } from "./ipc";

/** A time as the engine writes it: `485ms`, `5.5s`, `1m5s`, `3h2m`. */
export function shortTime(ms: number): string {
  if (ms < 1000) return `${Math.floor(ms)}ms`;
  const tenths = Math.round(ms / 100);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`;
  const s = Math.max(60, Math.floor(ms / 1000));
  const two = (a: number, x: string, b: number, y: string) => `${a}${x}${b > 0 ? `${b}${y}` : ""}`;
  if (s < 3600) return two(Math.floor(s / 60), "m", s % 60, "s");
  if (s < 86400) return two(Math.floor(s / 3600), "h", Math.floor((s % 3600) / 60), "m");
  return two(Math.floor(s / 86400), "d", Math.floor((s % 86400) / 3600), "h");
}

/** A count as the engine writes it: `950`, `1.2K`, `12K`, `1.2M`. */
export function shortCount(n: number): string {
  const one = (v: number) => v.toFixed(1).replace(/\.0$/, "");
  if (n < 1000) return String(n);
  if (n < 10_000) return `${one(n / 1000)}K`;
  if (n < 999_500) return `${Math.round(n / 1000)}K`;
  return n < 10_000_000 ? `${one(n / 1_000_000)}M` : `${Math.round(n / 1_000_000)}M`;
}

/** The same time in words: "8 seconds", "2 min 26 s", "1 h 2 min". */
export function timeInWords(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "less than a second";
  if (s < 60) return s === 1 ? "1 second" : `${s} seconds`;
  const m = Math.floor(s / 60), two = (a: string, n: number, unit: string) => (n > 0 ? `${a} ${n} ${unit}` : a);
  return m < 60 ? two(`${m} min`, s % 60, "s") : two(`${Math.floor(m / 60)} h`, m % 60, "min");
}

/** The line under the answer that ends a turn: how long it took and what it cost; the exact numbers, tokens too, are its title. Without the amount while amounts are hidden, and with the tokens where there is neither. */
export function turnLine(took: TurnTook, hidden = namesHidden()): { text: string; title: string } {
  const tokens = took.input + took.output;
  const time = took.elapsedMs === null ? [] : [shortTime(took.elapsedMs)];
  const cost = took.cost > 0 && !hidden ? [took.cost < 0.005 ? "<$0.01" : `$${took.cost.toFixed(2)}`] : [];
  const n = (v: number) => v.toLocaleString("en-US");
  return {
    text: [...(took.elapsedMs === null ? [] : [timeInWords(took.elapsedMs)]), ...cost.map((c) => c.replace("<", "less than "))].join(" \u00b7 ") || `${shortCount(tokens)} tokens`,
    title: `This turn: ${[...time, `${n(tokens)} tokens (${n(took.input)} in \u00b7 ${n(took.output)} out)`, ...cost].join(" \u00b7 ")}`,
  };
}

/** Which message carries the line: the last answer since the person's last message. -1 when the turn said nothing. */
export function answerOfTurn(turns: { role: string }[]): number {
  const roles = turns.map((t) => t.role);
  const at = roles.lastIndexOf("assistant");
  return at > roles.lastIndexOf("user") ? at : -1;
}

/** "18:40", "tomorrow 09:00", "26 Dec 09:00". */
export function moment(at: number, now: number): string {
  const then = new Date(at), today = new Date(now);
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(then) - day(today)) / 86_400_000);
  return days === 0 ? time : days === 1 ? `tomorrow ${time}` : `${then.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

/** The same inside a sentence: "at 18:40", "tomorrow 09:00", "on 26 Dec 09:00". */
export const momentIn = (at: number, now: number): string => { const m = moment(at, now); return /^\d\d:/.test(m) ? `at ${m}` : /^\d/.test(m) ? `on ${m}` : m; };
