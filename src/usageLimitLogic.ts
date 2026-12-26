import { ux } from "./uxText";

/** Mirrors the host's `UsageLimitView`: whole cents, so the window never handles a float. */
export interface UsageLimitView { warnCents: number | null; stopCents: number | null; stopRequests: number | null; /** minutes the AI may work on one message */ runMinutes?: number | null; limitedByAdmin: boolean; canRaise: boolean; policyProblem: string | null; note?: string | null }

/** Nothing is set by default: no dollar limit and no request limit. */
export const noLimitSet = (v: UsageLimitView): boolean => v.stopCents === null && v.stopRequests === null && v.warnCents === null && !v.runMinutes;

/** The same range the host accepts: one cent to $1,000 (the host refuses anything else). */
export const MIN_CENTS = 1;
export const MAX_CENTS = 100_000;

export const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
export const MAX_REQUESTS = 100_000;

/** What the person typed ("3", "3.5", "$3.50") as whole cents, or the sentence saying what is allowed. */
export function parseDollars(typed: string): { ok: true; cents: number } | { ok: false; why: string } {
  const text = typed.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, why: ux.usageAmountWhy };
  const cents = Math.round(Number(text) * 100);
  if (!Number.isSafeInteger(cents) || cents < MIN_CENTS || cents > MAX_CENTS) return { ok: false, why: ux.usageAmountWhy };
  return { ok: true, cents };
}

/** An empty box is "no limit"; a number of requests is a whole number from 1 to 100,000. */
export function parseRequests(typed: string): { ok: true; requests: number | null } | { ok: false; why: string } {
  const text = typed.trim();
  if (text === "") return { ok: true, requests: null };
  if (!/^\d+$/.test(text)) return { ok: false, why: ux.usageRequestsWhy };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_REQUESTS) return { ok: false, why: ux.usageRequestsWhy };
  return { ok: true, requests: n };
}

/** An empty box is "no limit"; else whole minutes, a day at most. */
export function parseMinutes(typed: string): { ok: true; minutes: number | null } | { ok: false; why: string } {
  const text = typed.trim(), n = Number(text);
  if (text === "") return { ok: true, minutes: null };
  return /^\d+$/.test(text) && n >= 1 && n <= 1440 ? { ok: true, minutes: n } : { ok: false, why: ux.usageMinutesWhy };
}

type Parsed = { ok: true; warnCents: number | null; stopCents: number | null; stopRequests: number | null } | { ok: false; field: "warn" | "stop" | "requests"; why: string };

/** All levels at once: an empty box means no limit, each filled one must be fine, and the reminder must be lower than the stop. */
export function parseLevels(warn: string, stop: string, requests = ""): Parsed {
  const level = (typed: string) => (typed.trim() === "" ? ({ ok: true, cents: null } as const) : parseDollars(typed));
  const w = level(warn);
  if (!w.ok) return { ok: false, field: "warn", why: w.why };
  const s = level(stop);
  if (!s.ok) return { ok: false, field: "stop", why: s.why };
  const r = parseRequests(requests);
  if (!r.ok) return { ok: false, field: "requests", why: r.why };
  if (w.cents !== null && s.cents !== null && w.cents >= s.cents) return { ok: false, field: "warn", why: ux.usageWarnBelowStop };
  return { ok: true, warnCents: w.cents, stopCents: s.cents, stopRequests: r.requests };
}

/** What the engine reports about this chat's use (`session_stats`): a price-based cost, and tokens. Anything else is ignored. */
export interface Spend { costUsd: number | null; tokens: number; requests: number }

export function spendFrom(stats: Record<string, unknown> | null | undefined): Spend {
  const figure = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  // The advisors' reviews are not in the engine's own figures; the host adds them beside.
  const own = figure(stats?.cost), advisors = figure(stats?.advisorCost) ?? 0;
  const cost = own === null && advisors === 0 ? null : (own ?? 0) + advisors;
  const counted = stats?.tokens;
  const tokens = counted && typeof counted === "object" && "total" in counted && typeof counted.total === "number" ? counted.total : 0;
  const asked = (figure(stats?.requests) ?? figure(stats?.assistantMessages) ?? 0) + (figure(stats?.advisorRequests) ?? 0);
  return { costUsd: cost, tokens, requests: asked };
}

/** What a chat that has used the AI but reports no price looks like: a sign-in or endpoint with no price list. The limit cannot count it. */
export const reportsNoPrice = (s: Spend): boolean => s.tokens > 0 && (s.costUsd ?? 0) === 0;

const spent = (s: Spend): string | null => (s.costUsd !== null && s.costUsd > 0 ? dollars(Math.max(1, Math.round(s.costUsd * 100))) : null);

/** The chat's use, as the engine reports it, in the person's words. Never invents a figure. */
export function usageLine(s: Spend, view: UsageLimitView | null = null): string {
  const used = spent(s);
  if (used) return ux.usageSoFar(used);
  if (!reportsNoPrice(s)) return ux.usageNone;
  const counted = ux.usageRequestsSoFar(s.requests);
  return view && view.stopRequests !== null ? counted : `${ux.usageNoPrice} ${counted}`;
}

/** The calm line when the reminder level is passed. Without a figure from the engine it still says what is true. */
export function warnLine(s: Spend, view: UsageLimitView): string {
  const used = spent(s);
  return used && view.stopCents !== null ? ux.usageWarn(used, dollars(view.stopCents)) : ux.usageWarnNoFigure;
}

/** The sentence when the limit stopped a turn: what happened, that nothing was lost, and the next step. `basis` is what tripped it. */
export function stopLine(view: UsageLimitView, basis: "money" | "requests" = "money"): string {
  if (view.canRaise) {
    if (basis === "requests") return ux.usageStoppedRequests(view.stopRequests ?? 0);
    return ux.usageStopped(dollars(view.stopCents ?? 0));
  }
  if (view.policyProblem) return `${ux.usageStoppedAdmin} ${ux.usagePolicyProblem}`;
  return view.limitedByAdmin ? ux.usageStoppedAdmin : ux.usageStoppedTop;
}

const requestsWord = (n: number) => (n === 1 ? "1 request" : `${n} requests`);

/** The small calm chip in the chat header: what this chat has used, as the engine reports it, in the person's words. `null`: nothing to say yet. */
export function chipText(s: Spend, view: UsageLimitView | null): string | null {
  const used = spent(s);
  const noLimit = view !== null && noLimitSet(view);
  const requestsBased = view !== null && view.stopRequests !== null;
  let main: string | null = null;
  if (used) main = ux.chipDollars(used);
  else if (s.requests > 0 && (reportsNoPrice(s) || requestsBased)) main = requestsBased && view ? ux.chipRequestsOf(s.requests, view.stopRequests as number) : requestsWord(s.requests);
  if (main && noLimit) return `${main} · ${ux.usageNoneSet}`;
  if (!main && noLimit) return ux.usageNoneSet;
  return main;
}

/** What the restart that a raise needs did to anything in flight, in plain words. History is kept; running work is stopped; messages
 *  that were still waiting to be sent are not sent. Empty when nothing was in flight. */
export function restartNotes(working: boolean, waiting: number): string[] {
  const notes: string[] = [];
  if (working) notes.push(ux.usageRestartStoppedWork);
  if (waiting > 0) notes.push(ux.usageRestartDroppedQueue(waiting));
  return notes;
}

/** Three quarters of a limit, or the reminder level, are used; or the company's limit could not be read, which must be seen. */
export function limitNear(spend: Spend, view: UsageLimitView | null): boolean {
  if (!view) return false;
  const cents = (spend.costUsd ?? 0) * 100;
  return view.policyProblem !== null || (view.warnCents !== null && cents >= view.warnCents) || (view.stopCents !== null && cents >= view.stopCents * 0.75) || (view.stopRequests !== null && spend.requests >= view.stopRequests * 0.75);
}
