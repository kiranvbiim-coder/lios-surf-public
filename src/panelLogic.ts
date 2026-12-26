/** The rules for a Suite's page beside the chat (row 5.1). Pure, so they can be tested without a window. */
import type { PanelInfo } from "./ipc";
import { newLook } from "./newlook/look";

/** What a page may send the host. Anything else is ignored: the host never acts on a message it did not expect. */
export type FromPage =
  | { type: "hello" }
  | { type: "theme"; id: number }
  | { type: "call"; id: number; tool: string; args: Record<string, unknown> };

const MOST_ARGUMENT_BYTES = 32 * 1024;
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,80}$/;

export function parseFromPage(data: unknown): FromPage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  if (m.lios !== 1) return null;
  if (m.type === "hello") return { type: "hello" };
  const id = m.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return null;
  if (m.type === "theme") return { type: "theme", id };
  if (m.type !== "call") return null;
  if (typeof m.tool !== "string" || !TOOL_NAME.test(m.tool)) return null;
  const args = m.args === undefined || m.args === null ? {} : m.args;
  if (typeof args !== "object" || Array.isArray(args)) return null;
  let size = 0;
  try { size = JSON.stringify(args).length; } catch { return null; /* the page is told that its request cannot be read */ }
  if (size > MOST_ARGUMENT_BYTES) return null;
  return { type: "call", id, tool: m.tool, args: args as Record<string, unknown> };
}

/** What the host answers a page. A refusal is an answer with words, never a thrown error the page could take apart. */
export interface PanelReply { lios: 1; type: "reply"; id: number; ok: boolean; text: string; data?: unknown }

export function replyFor(id: number, answer: { ok: boolean; text: string; data?: unknown }): PanelReply {
  const reply: PanelReply = { lios: 1, type: "reply", id, ok: answer.ok, text: answer.text };
  if (answer.data !== undefined && answer.data !== null) reply.data = answer.data;
  return reply;
}

/** The sentence a person reads when the host itself could not take the request (never the raw error). */
export const PANEL_FAILED = "That didn't work. Nothing was changed. Try again.";
export const BAD_PAGE_REQUEST = "That request wasn't understood, so nothing was done.";

export function failureFor(id: number, text: string = PANEL_FAILED): PanelReply {
  return { lios: 1, type: "reply", id, ok: false, text };
}

/** The look a page is given: the app's own colours and the light or dark choice, so a page never has to guess. */
export const TOKEN_NAMES = ["bg", "surface", "surface-2", "text", "text-2", "muted", "line", "line-strong", "accent", "accent-text", "accent-wash", "danger", "ok"] as const;
/** Pages know the text on the accent as `accent-text`; the window calls it `on-accent`. */
const SOURCE: Partial<Record<(typeof TOKEN_NAMES)[number], string>> = { "accent-text": "on-accent" };
/** `mode` says whether the tokens are light (the new look) or dark. */
export interface PanelTheme { mode: "dark" | "light"; tokens: Record<string, string>; font: string }

export function themeFrom(read: (variable: string) => string, light: boolean = newLook()): PanelTheme {
  const tokens: Record<string, string> = {};
  for (const name of TOKEN_NAMES) {
    const value = read(`--${SOURCE[name] ?? name}`).trim();
    if (value) tokens[name] = value;
  }
  return { mode: light ? "light" : "dark", tokens, font: read("--font").trim() };
}

/** The right pane's tabs: Files first, then one per page, named by the screen's own title. A title two Suites share carries the Suite's name. */
export interface Tab { key: string; label: string; panel?: PanelInfo }

export function tabsFor(panels: PanelInfo[]): Tab[] {
  const count = new Map<string, number>();
  for (const p of panels) count.set(p.title, (count.get(p.title) ?? 0) + 1);
  return [
    { key: "files", label: "Files" },
    ...panels.map((p) => ({ key: `${p.suiteId}/${p.screenId}`, label: (count.get(p.title) ?? 0) > 1 ? `${p.title} (${p.suite})` : p.title, panel: p })),
  ];
}

/** The tab to show: the person's choice while it still exists, else Files. */
export function activeTab(tabs: Tab[], wanted: string): Tab {
  return tabs.find((t) => t.key === wanted) ?? tabs[0];
}
