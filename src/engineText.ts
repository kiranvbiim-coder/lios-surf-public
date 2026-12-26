import type { CommandChoice, SettingDef, Sequenced } from "./ipc";
import { brand } from "./brand";

/** The one place the engine's own words enter the window (design: "one brand filter", docs/DECISIONS.md). Everything the host sends
 *  as prose goes through `brand` here, so a screen that shows it does not have to remember to. Not touched on purpose:
 *  - streamed text (`assistantDelta`, `thinkingDelta`, `btwDelta`): a chunk can end inside the word, so the screens that
 *    join the chunks (Markdown, ThinkingBlock) apply `brand` to the whole text;
 *  - values the host sends back to the engine: dialog choices (the answer is the choice's own text), command and tool names,
 *    ids, file contents (`diff`), the composer text the engine fills in (`editorText`). */
const b = (s: string | null | undefined): string | null | undefined => (s == null ? s : brand(s));
const req = (s: string): string => brand(s);

export function brandEvent(e: Sequenced): Sequenced {
  switch (e.kind) {
    case "notice": return { ...e, message: req(e.message) };
    case "progress": return { ...e, message: req(e.message) };
    case "commandOutput": return { ...e, text: req(e.text) };
    case "answerFooter": return { ...e, text: req(e.text) };
    case "note": return { ...e, text: req(e.text), detail: e.detail === undefined ? undefined : req(e.detail) };
    case "advice": return { ...e, notes: e.notes.map((n) => ({ ...n, text: req(n.text), advisor: n.advisor === undefined ? undefined : req(n.advisor) })) };
    case "status": return { ...e, text: b(e.text) as string | null };
    case "widget": return { ...e, lines: e.lines ? e.lines.map(req) : e.lines };
    case "title": return { ...e, text: req(e.text) };
    case "openUrl": return { ...e, instructions: b(e.instructions) as string | null };
    case "subagent": return { ...e, agent: req(e.agent), description: b(e.description) as string | null };
    case "helpers": return { ...e, helpers: e.helpers.map((h) => ({ ...h, agent: req(h.agent), job: req(h.job), stopReason: b(h.stopReason) as string | null, name: req(h.name), intent: b(h.intent) as string | null, retry: b(h.retry) as string | null, model: b(h.model) as string | null, tool: b(h.tool) as string | null, result: b(h.result) as string | null, steps: h.steps.map((s) => ({ ...s, text: req(s.text) })) })) };
    // The words of a task go back when it is ticked: `stepText` filters them where they are drawn.
    case "plan": return { ...e, plan: { ...e.plan, goal: e.plan.goal ? { ...e.plan.goal, text: req(e.plan.goal.text) } : null } };
    case "sessionChanged": return e.title === undefined ? e : { ...e, title: req(e.title) };
    case "toolStart": return { ...e, intent: b(e.intent) as string | null };
    case "btw": return { ...e, record: { ...e.record, question: req(e.record.question), answer: req(e.record.answer), error: b(e.record.error) ?? undefined, followUps: e.record.followUps.map((t) => ({ ...t, question: req(t.question), answer: req(t.answer), error: b(t.error) ?? undefined })) } };
    default: return e;
  }
}

/** The settings catalogue as shown: descriptions in `brand` words. Keys, defaults and the allowed values of a choice stay exactly as the engine
 *  has them (they are what is compared and saved); the list shows a default or a choice through `brandValue` where it draws it. */
export function brandDefs(defs: Record<string, SettingDef>): Record<string, SettingDef> {
  const out: Record<string, SettingDef> = {};
  for (const [k, d] of Object.entries(defs)) out[k] = { ...d, description: brand(d.description ?? "") };
  return out;
}

/** The engine's commands and skills as listed: descriptions in `brand` words; names stay (they are typed and sent back). */
export const brandCommands = (list: CommandChoice[]): CommandChoice[] => list.map((c) => ({ ...c, description: c.description === null ? null : brand(c.description), hint: c.hint === null ? null : brand(c.hint) }));

/** What a refused call carries: text (the host's sentence) or an Error; either way its words pass through `brand`. */
export function brandError(e: unknown): unknown {
  if (typeof e === "string") return brand(e);
  if (e instanceof Error) { e.message = brand(e.message); return e; }
  return e;
}
