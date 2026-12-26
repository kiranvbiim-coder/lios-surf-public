/** The rules for the Helpers tab and the one-line strip in the chat. Pure, so they are tested without a window. The host sends a full
 *  snapshot of every helper whenever one changes; names, jobs, steps and results are masked there and shown here exactly as given. */
import type { HelperStep, HelperView } from "./ipc";
import { plainTool } from "./steps";
import { ux } from "./uxText";
import { fmtCost, fmtDuration, fmtPercent, fmtTokens } from "./vendor/omp-tool-view/collab-web/src/lib/format";

export type { HelperView };

/** Steps shown on a card; the rest collapse into "+N earlier". */
export const STEPS_SHOWN = 3;
/** A result longer than this (or with more lines than RESULT_LINES) gets "Show more". */
export const RESULT_CHARS = 180;
export const RESULT_LINES = 3;

export const isActive = (h: HelperView) => h.status === "working" || h.status === "waiting" || h.status === "stuck";
export const isEnded = (h: HelperView) => !isActive(h);

/** Working ones first, then waiting, then the ones that stopped, then done; the host's order is kept within each group. */
const RANK: Record<HelperView["status"], number> = { working: 0, stuck: 0, waiting: 1, failed: 2, stopped: 2, done: 3 };
export function orderHelpers(helpers: HelperView[]): HelperView[] {
  return helpers.map((h, i) => ({ h, i })).sort((a, b) => RANK[a.h.status] - RANK[b.h.status] || a.i - b.i).map((x) => x.h);
}

/** The sign of a helper: a form and a colour that belong to its name, the same in every chat and after a new start. It only helps to find a helper again: two names may share a colour, or
 *  seldom both, so it always stands beside the name. Amber, red and grey are not among the colours: they say how something stands. */
export const FORMS = ["circle", "square", "triangle", "diamond", "bar"] as const;
export const FAMILIES = ["violet", "indigo", "rose", "bone", "aurora"] as const;
export function signOf(name: string): { form: (typeof FORMS)[number]; family: (typeof FAMILIES)[number] } {
  let n = 2166136261;
  for (const c of name) n = Math.imul(n ^ c.codePointAt(0)!, 16777619) >>> 0;
  n = (n ^ (n >>> 15)) >>> 0;
  return { form: FORMS[n % FORMS.length], family: FAMILIES[Math.floor(n / FORMS.length) % FAMILIES.length] };
}

/** "3 helpers working", "1 helper waiting", "Helpers: all done", "Helpers: stopped"; null when there are none. */
export function summaryText(helpers: HelperView[]): string | null {
  if (helpers.length === 0) return null;
  const working = helpers.filter((h) => h.status === "working" || h.status === "stuck").length;
  const waiting = helpers.filter((h) => h.status === "waiting").length;
  if (working > 0) return ux.helpersWorking(working + waiting);
  if (waiting > 0) return ux.helpersWaiting(waiting);
  if (helpers.every((h) => h.status === "failed")) return ux.helpersAllFailed;
  return helpers.every((h) => h.status === "stopped" || h.status === "failed") ? ux.helpersAllStopped : ux.helpersAllDone;
}

/** The tab's label: the count only while something is going on. */
export function tabLabel(helpers: HelperView[]): string {
  const active = helpers.filter(isActive).length;
  return active > 0 ? ux.helpersTabBusy(active) : ux.helpersTab;
}

/** "Stop all" works while at least one helper can be stopped. */
export const canStopAll = (helpers: HelperView[]) => helpers.some((h) => isActive(h) && h.canStop);
export const canStopOne = (h: HelperView) => isActive(h) && h.canStop;

/** The newest finished steps (the running one is the activity line), and how many more there were. */
export function stepsView(all: HelperStep[], running = false): { shown: HelperStep[]; earlier: number; earlierText: string | null } {
  const steps = running ? all.slice(1) : all;
  const shown = steps.slice(0, STEPS_SHOWN);
  const earlier = Math.max(0, steps.length - shown.length);
  return { shown, earlier, earlierText: earlier > 0 ? ux.helpersEarlier(earlier) : null };
}

/** The engine's own words for where a helper is (`running`, `pending`, `completed`, `failed`, `aborted`); "stuck" is Team mode's. */
const STATUS: Record<HelperView["status"], string> = { working: "running", waiting: "pending", done: "completed", failed: "failed", stopped: "aborted", stuck: "stuck" };
export const statusWord = (h: HelperView): string => STATUS[h.status];

/** A step as the engine words it: the tool and what it works on. A server's tool reads "server: tool", as on the step in the chat. */
export const stepText = (s: HelperStep): string => s.text.replace(/^mcp__\S+/, plainTool);

/** What it is doing now, as the engine's agent row says it: the running tool with its time, else its last intent. The host puts the running tool first in `steps`. */
export function activityLine(h: HelperView, nowMs: number): { what: string; time: string | null } | null {
  if (!isActive(h)) return null;
  if (h.tool) {
    const what = h.steps[0] ? stepText(h.steps[0]) : plainTool(h.tool);
    return { what, time: h.toolStartedAt === null ? null : fmtDuration(Math.max(0, nowMs - h.toolStartedAt)) };
  }
  return h.intent === null ? null : { what: h.intent, time: null };
}

/** The engine's figures for a helper, in its own short forms: "12.3k tok", "ctx 5%", "$0.004", "4 tools", "2m05s". Nothing is said before there is something to say. */
export function figures(h: HelperView, ms: number): string[] {
  return [
    ...(h.tokens > 0 ? [`${fmtTokens(h.tokens)} tok`] : []),
    ...(h.contextTokens !== null && h.contextWindow ? [`ctx ${fmtPercent((h.contextTokens / h.contextWindow) * 100)}`] : []),
    ...(h.cost > 0 ? [fmtCost(h.cost)] : []),
    ...(h.toolCount > 0 ? [`${h.toolCount} ${h.toolCount === 1 ? "tool" : "tools"}`] : []),
    ...(ms >= 1000 ? [fmtDuration(ms)] : []),
  ];
}

/** Time so far: it keeps counting from when the snapshot arrived while the helper works, and stands still once it is over. */
export function liveElapsedMs(h: HelperView, receivedAt: number, now: number): number {
  return h.elapsedMs + (isActive(h) ? Math.max(0, now - receivedAt) : 0);
}

export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60), s = total % 60;
  if (m === 0) return ux.helpersSeconds(s);
  return s === 0 ? ux.helpersMinutes(m) : `${ux.helpersMinutes(m)} ${ux.helpersSeconds(s)}`;
}

/** What a screen reader says for a card: "Explore, Counting the lines in notes.txt, Working, 12 seconds". */
export const cardSpoken = (h: HelperView, ms: number) => `${ux.helpersChange(h.name, h.job, statusWord(h))}, ${elapsedText(ms)}`;

/** Whether the result is long enough to need "Show more". */
export function resultNeedsMore(result: string | null): boolean {
  if (!result) return false;
  return result.length > RESULT_CHARS || result.split("\n").length > RESULT_LINES;
}

/** What to announce politely when snapshots change: only a helper's change of state, never its every step. */
export function announcements(before: HelperView[], after: HelperView[]): string[] {
  const was = new Map(before.map((h) => [h.id, h.status]));
  const out: string[] = [];
  for (const h of after) {
    if (was.get(h.id) === h.status) continue;
    if (h.status === "done") out.push(ux.helpersNowDone(h.name));
    else if (h.status === "stopped" || h.status === "failed") out.push(ux.helpersNowStopped(h.name));
    else if (h.status === "stuck") out.push(ux.helpersNowStuck(h.name));
    else if (h.status === "waiting") out.push(ux.helpersNowWaiting(h.name));
    else if (was.has(h.id)) out.push(ux.helpersNowWorking(h.name));
  }
  return out;
}

/** The helpers the AI asked for in one chat, and when that picture came. */
export interface HelpersState { list: HelperView[]; at: number }
export const NO_HELPERS: HelpersState = { list: [], at: 0 };
