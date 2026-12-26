import type { UsedOnDay } from "./ipc";
import { short } from "./statsRows";
import { dollars } from "./usageLimitLogic";

export type By = "day" | "model" | "folder";
export type Since = "7" | "30" | "all";
/** How a use was paid for: with money, by a subscription, or not known. */
export type Billed = "paid" | "plan" | "unsure";
/** `paid`, `plan` and `unsure` are millionths of a dollar and never added together: only the first is money that was spent. */
export interface Sum { name: string; calls: number; /** Naming a chat, shortening it and the like. */ side: number; tokens: number; paid: number; plan: number; unsure: number; unpriced: number }
/** Who is signed in to a provider, by the number of the sign-in: with a key, or through the browser with a subscription. */
export type SignIns = Record<string, { id: number; key: boolean }[]>;

/** Providers there is only a subscription for. */
export const PLANS = ["openai-codex", "github-copilot", "xai-oauth", "google-ai-ultra", "cursor"];
/** Providers with both, a key and a subscription. */
const BOTH = ["anthropic"];
export function billed(u: UsedOnDay, signIns: SignIns): Billed {
  if (PLANS.includes(u.provider)) return "plan";
  const all = signIns[u.provider] ?? [], its = u.signIn === null ? undefined : all.find((a) => a.id === u.signIn);
  if (its) return its.key ? "paid" : "plan";
  // It was not written down which sign-in it was, or that one is gone: only where all who are signed in pay in the same way is it still known.
  if (u.signIn === null && all.length > 0 && all.every((a) => a.key === all[0].key)) return all[0].key ? "paid" : "plan";
  return BOTH.includes(u.provider) || all.some((a) => !a.key) ? "unsure" : "paid";
}

const two = (n: number) => String(n).padStart(2, "0");
/** The first day that still counts, written as the days are: today is one of the seven. */
export function firstDay(since: Since, now: Date): string {
  if (since === "all") return "";
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(since) + 1);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
const none = (name: string): Sum => ({ name, calls: 0, side: 0, tokens: 0, paid: 0, plan: 0, unsure: 0, unpriced: 0 });
/** The sums of one kind: days with the newest first, models and folders with the most tokens first. */
export function sums(all: UsedOnDay[], by: By, from: string, signIns: SignIns): Sum[] {
  const out = new Map<string, Sum>();
  for (const u of all) {
    if (u.day < from) continue;
    const name = u[by] || (!u.folder && !u.model ? "Deleted chats" : by === "model" ? "Not named" : "No folder"), s = out.get(name) ?? none(name);
    s.calls += u.calls; s.side += u.side; s.tokens += u.input + u.output + u.cached; s.unpriced += u.unpriced; s[billed(u, signIns)] += u.micro;
    out.set(name, s);
  }
  return [...out.values()].sort((a, b) => (by === "day" ? b.name.localeCompare(a.name) : b.tokens - a.tokens || a.name.localeCompare(b.name)));
}
export function total(list: Sum[]): Sum {
  const all = none("All");
  for (const s of list) for (const k of ["calls", "side", "tokens", "paid", "plan", "unsure", "unpriced"] as const) all[k] += s[k];
  return all;
}
const amount = (micro: number): string => { const cents = Math.round(micro / 10_000); return cents === 0 ? "under $0.01" : dollars(cents); };
/** Money as the engine wrote it. It writes the list price also where a subscription covers the use, so that is said and stands by itself; what it wrote no price for is said too. */
export function money(s: Pick<Sum, "paid" | "plan" | "unsure" | "unpriced">): string {
  const parts = [s.paid && `${amount(s.paid)} spent`, s.plan && `${amount(s.plan)} worth at list price, not a bill`, s.unsure && `${amount(s.unsure)} at list price, by a subscription or as a bill`].filter(Boolean);
  return parts.length === 0 ? "No price" : [...parts, s.unpriced && `${s.unpriced} without a price`].filter(Boolean).join(", ").replace(/^u/, "U");
}
const place = (day: string) => { const [y, m, d] = day.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
/** A look back over one year: on how many days, the longest row of days, the fullest day, and what was used most. `null`: nothing in it. */
export function lookBack(all: UsedOnDay[], year: number): { days: number; row: number; fullest: Sum; model: Sum; folder: Sum | null; sum: Sum } | null {
  const its = all.filter((u) => u.day.startsWith(`${year}-`) && u.calls > 0), days = sums(its, "day", "", {});
  if (days.length === 0) return null;
  let row = 1, now = 1;
  const places = days.map((d) => place(d.name));
  for (let i = 1; i < places.length; i++) { now = places[i - 1] - places[i] === 1 ? now + 1 : 1; row = Math.max(row, now); }
  const most = (by: By) => sums(its, by, "", {}).sort((a, b) => b.calls - a.calls || b.tokens - a.tokens)[0];
  return { days: days.length, row, fullest: most("day"), model: most("model"), folder: its.some((u) => u.folder) ? most("folder") : null, sum: total(days) };
}
/** The years there is something of, newest first. */
export const years = (all: UsedOnDay[]): number[] => [...new Set(all.filter((u) => u.calls > 0).map((u) => Number(u.day.slice(0, 4))))].filter(Boolean).sort((a, b) => b - a);
export const answers = (n: number) => (n === 1 ? "1 answer" : `${n.toLocaleString("en-US")} answers`);
/** "2 answers and 3 small jobs": what the AI program asked a model for by itself is no answer. */
export const asked = (s: Pick<Sum, "calls" | "side">) => [s.calls || !s.side ? answers(s.calls) : "", s.side ? (s.side === 1 ? "1 small job" : `${s.side.toLocaleString("en-US")} small jobs`) : ""].filter(Boolean).join(" and ");
export const tokens = (n: number) => `${short(n)} tokens`;
/** `2026-12-24` as "Thu 24 Dec". */
export const dayName = (day: string): string => { const [y, m, d] = day.split("-").map(Number); return y && m && d ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : day; };
