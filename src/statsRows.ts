/** The engine's session figures (`get_session_stats`) as its own `/session` report groups and names them: Messages, Tokens, Cost, then Provider
 *  (command-controller.ts 655-808, session-info.tsx in the engine). A figure the engine did not send is not shown. */
export interface StatsSection { title: string; /** Names, not counts: read from the left, over the whole width. */ wide?: boolean; rows: [string, string][]; total?: string }
export interface ContextUse { used: string; window: string; percent: number; exact: string }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const count = (n: number) => n.toLocaleString("en-US");
const credit = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const most = (v: unknown): [string, number][] =>
  Object.entries(record(v)).flatMap(([k, n]): [string, number][] => (num(n) === null ? [] : [[k, num(n)!]])).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));

/** The speed of the chat from the engine's state (`fastModeEnabled` also stands for Ultrafast). `null`: it did not say. */
export function speedOf(state: unknown): string | null {
  const s = record(state);
  return s.slowModeEnabled === true ? "slow, answers may wait and cost less" : s.fastModeEnabled === true ? "fast, it costs more" : s.fastModeEnabled === false || s.slowModeEnabled === false ? "normal" : null;
}

/** 1.2K, 24K, 1.5M, as the engine shortens counts. */
export function short(n: number): string {
  const one = (x: number) => x.toFixed(1).replace(/\.0$/, "");
  if (n < 1_000) return String(n);
  if (n < 10_000) return `${one(n / 1_000)}K`;
  if (n < 999_500) return `${Math.round(n / 1_000)}K`;
  if (n < 10_000_000) return `${one(n / 1_000_000)}M`;
  return `${Math.round(n / 1_000_000)}M`;
}

export function contextUse(stats: Record<string, unknown> | null | undefined): ContextUse | null {
  const ctx = record(stats?.contextUsage), used = num(ctx.tokens), all = num(ctx.contextWindow);
  if (used === null || !all || all <= 0) return null;
  return { used: short(used), window: short(all), percent: num(ctx.percent) ?? (used / all) * 100, exact: `${count(used)} of ${count(all)} tokens` };
}

export function statsSections(stats: Record<string, unknown> | null | undefined): StatsSection[] {
  if (!stats) return [];
  const out: StatsSection[] = [];
  const add = (title: string, rows: [string, string | null][], total?: string | null) => {
    const shown = rows.filter((r): r is [string, string] => r[1] !== null);
    if (shown.length || total) out.push({ title, rows: shown, ...(total ? { total } : {}) });
  };
  const n = (v: unknown) => { const x = num(v); return x === null ? null : count(x); };
  /** Shown only when there is any. */
  const some = (v: unknown) => (num(v) ? n(v) : null);
  const refused = most(stats.editRejections);
  add("Messages", [
    ["User", n(stats.userMessages)], ["Assistant", n(stats.assistantMessages)], ["Tool calls", n(stats.toolCalls)], ["Tool results", n(stats.toolResults)],
    ["Edit rejections", refused.length ? `${count(refused.reduce((s, [, c]) => s + c, 0))} (${refused.map(([k, c]) => `${k.replaceAll("_", " ")} ${c}`).join(", ")})` : null],
  ], n(stats.totalMessages));
  const tokens = record(stats.tokens);
  add("Tokens", [
    ["Input", n(tokens.input)], ["Output", n(tokens.output)], ["Cache read", some(tokens.cacheRead)], ["Cache write", some(tokens.cacheWrite)],
    ["Calls without token counts", some(stats.tokensMissingCalls)],
  ], n(tokens.total));
  const reviews = num(stats.advisorCost) ?? 0, cost = (num(stats.cost) ?? 0) + reviews, premium = Math.round((num(stats.premiumRequests) ?? 0) * 100) / 100;
  const aiu = record(stats.aiu), nano = num(aiu.nano), credits = record(stats.credits);
  add("Cost", [
    ["Covered by a subscription, at list price", num(stats.coveredCost) ? `$${num(stats.coveredCost)!.toFixed(4)}` : null],
    ["A second AI reads along", reviews > 0 ? `$${reviews.toFixed(4)}` : null],
    ["AI credits (reported)", nano === null ? null : `${(nano / 1e9).toFixed(4)}${num(aiu.unknownCalls) ? "+" : ""}`],
    ["Calls without billing frame", some(aiu.unknownCalls)],
    ["Premium requests", premium > 0 ? count(premium) : null],
    ["Credits", num(credits.cost) === null ? null : credit(num(credits.cost)!)],
    ["Committed credits", num(credits.committedCost) === null ? null : credit(num(credits.committedCost)!)],
    ["Committed ACU", num(credits.acuCost) === null ? null : credit(num(credits.acuCost)!)],
  ], cost > 0 ? `$${cost.toFixed(4)}` : null);
  const served = most(stats.routedModels);
  if (served.length) out.push({ title: "Provider", wide: true, rows: [["Served", served.map(([m, c]) => (c > 1 ? `${m} ×${count(c)}` : m)).join(", ")]] });
  return out;
}
