// Ours, not the engine's: the few things its session-tree picker takes from the terminal (signals, key bindings, text width), as the window has them.
// scripts/vendor-session-tree.mjs bundles the engine's own picker (`tree-selector.tsx`, unchanged) against this file.

// Signals. Every write moves one clock; a computed value is worked out again when the clock has moved since, and effects run after the write.
let clock = 0;
let held = 0;
let effects: (() => void)[] = [];
function settle() {
  if (held > 0) return;
  held++;
  try { for (let before = -1, rounds = 0; before !== clock && rounds < 10; rounds++) { before = clock; for (const run of effects) run(); } } finally { held--; }
}
/** Opens a picker: the effects of the one before it end. */
export function open<T>(build: () => T): T { effects = []; return build(); }
export function signal<T>(value: T) {
  let now = value;
  const read = () => now;
  read.peek = read;
  read.set = (next: T) => { if (!Object.is(next, now)) { now = next; clock++; settle(); } };
  return read;
}
export function computed<T>(work: () => T): () => T {
  let at = -1;
  let value: T;
  return () => { if (at !== clock) { const started = clock; value = work(); at = started; } return value; };
}
export function batch<T>(work: () => T): T { held++; try { return work(); } finally { held--; settle(); } }
export function effect(run: () => void) { effects.push(run); run(); }
export const untrack = <T>(work: () => T): T => work();
export const getOwner = () => null;
export const runWithOwner = <T>(_: unknown, work: () => T): T => work();
export const onCleanup = () => {};
export const jsx = (type: unknown, props: unknown) => (typeof type === "function" ? type(props) : { type, props });
export const jsxs = jsx;
export const Fragment = "fragment";

// The branch graph beside the list is drawn only in the engine's own terminal app.
export const ConversationGraph = () => null;
export const conversationGraphShown = () => false;
export const nativeSupports = () => false;
export const nativeFeature = () => undefined;

// No icon font: the engine's labels then carry no glyph.
export const currentTheme = () => ({ symbols: { symbol: () => "" } });

// Default key bindings (pin `config/keybindings/app-keybindings.ts` 345-356, `tui-keybindings.ts` 14-95).
const KEYS: Record<string, readonly string[]> = {
  "app.interrupt": ["escape"], "app.tree.previousBranch": [], "app.tree.nextBranch": [], "app.tree.graph": ["alt+b"],
  "tui.input.submit": ["enter"], "tui.select.up": ["up"], "tui.select.down": ["down"], "tui.select.pageUp": ["pageUp"], "tui.select.pageDown": ["pageDown"],
  "tui.select.confirm": ["enter"], "tui.select.cancel": ["escape", "ctrl+c"],
  "tui.editor.cursorLeft": ["left", "ctrl+b"], "tui.editor.cursorRight": ["right", "ctrl+f"], "tui.editor.cursorWordLeft": ["alt+left", "ctrl+left", "alt+b"],
  "tui.editor.cursorWordRight": ["alt+right", "ctrl+right", "alt+f"], "tui.editor.cursorLineStart": ["home", "ctrl+a"], "tui.editor.cursorLineEnd": ["end", "ctrl+e"],
  "tui.editor.deleteCharBackward": ["backspace"], "tui.editor.deleteCharForward": ["delete", "ctrl+d"],
  "tui.editor.deleteWordBackward": ["ctrl+w", "alt+backspace", "ctrl+backspace", "super+alt+backspace"], "tui.editor.deleteWordForward": ["alt+delete", "alt+d", "ctrl+delete"],
  "tui.editor.deleteToLineStart": ["ctrl+u"], "tui.editor.deleteToLineEnd": ["ctrl+k"],
};
type Key = { id: string };
const idOf = (key: Key | string) => (typeof key === "string" ? key : key.id);
const bindings = {
  keysFor: (action: string) => KEYS[action] ?? [],
  matches: (key: Key | string, action: string) => (KEYS[action] ?? []).includes(idOf(key)),
  matchesId: (id: string, action: string) => (KEYS[action] ?? []).includes(id),
};
export const getKeybindings = () => bindings;
export const matchesAppInterrupt = (key: Key | string) => bindings.matches(key, "app.interrupt");
export const matchesSelectCancel = (key: Key | string) => bindings.matches(key, "tui.select.cancel");
export const selectKeyId = (key: Key | string) => idOf(key); // No key here is moved from its default.
export const appToolsExpandKeys = () => ["ctrl+o"];
export const matchesAnyKey = (key: Key | string, keys: readonly string[]) => keys.includes(idOf(key));
export const canonicalKeyId = (id: string) => id;
export const kbdKeys = (id: string) => id.split("+");
export const formatKey = (id: string) => id;
export const formatKeys = (ids: readonly string[]) => ids.join("/");
export const formatKeyTwice = formatKey;
export const keyStyleOf = () => undefined;
export const keyHintPlatform = () => undefined;

// Buttons of the rewind bar, drawn by the window.
export const ActionButton = (props: unknown) => ({ type: "button", props });
export const keyTitle = (id: string) => id;

// Text made safe for one row.
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
export const sanitizeText = (text: string) => text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(ANSI, "").replace(CONTROL, "");
export const stripControl = sanitizeText;
export const DEFAULT_TAB_WIDTH = 3;
export const flattenLine = (text: string) => text.replace(/\s+/g, " ").trim();
export const singleLine = (text: string) => text.replace(/\t/g, " ".repeat(DEFAULT_TAB_WIDTH)).replace(/[\r\n]+/g, " ");
export const replaceTabs = (text: string) => text.replaceAll("\t", " ".repeat(DEFAULT_TAB_WIDTH));
export const normalizeLineEndings = (text: string) => text.replaceAll("\r\n", "\n").replace(/\r+/g, " ");
export const shortenHomeIn = (text: string) => text; // The host has shown the home folder as ~ already.
export const sanitizeDisplaySingleLine = (text: string) => singleLine(sanitizeText(text));
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const pluralize = (word: string, count: number) => (count === 1 ? word : `${word}s`);
export function* segmentGraphemes(text: string) { yield* new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text); }

// Widths are counted in characters: the window cuts a row that is too long by itself.
export const Ellipsis = { Unicode: 0, Ascii: 1, None: 2, Omit: 2 };
export const truncateToWidth = (text: string, width: number) => (text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text);
export const wrapTextWithAnsi = (text: string) => [text];
export const Bun = { stringWidth: (text: string) => text.length, stripANSI: (text: string) => text.replace(ANSI, ""), env: {} as Record<string, string | undefined> };
export const homedir = () => "";
export const platform = () => "";
export const sep = "/";
export const isAbsolute = (p: string) => p.startsWith("/");
export const resolve = (...parts: string[]) => parts.join("/");
export const normalize = (p: string) => p;
export const expandWindowsLongPath = (p: string) => p;
export const getWindowsShortPath = (p: string) => p;

// Flags of an assistant error (pin `ai/src/error/flags.ts` 40-42).
export const Flag = { SilentAbort: 0x0200_0000, UserInterrupt: 0x0400_0000, Abort: 0x0800_0000 };
export const is = (id: number | undefined, flag: number) => ((id ?? 0) & 0x1000) !== 0 && ((id ?? 0) & flag) !== 0;
export const createCustomMessage = (customType: string, content: unknown, display: boolean, details: unknown, timestamp: string, attribution?: string) => ({ role: "custom", customType, content, display, details, attribution, timestamp: Date.parse(timestamp) });
export const providerDisplayName = (provider: string) => provider;
/** Code blocks inside a message are offered one by one only by the engine's copy picker. */
export const lexMarkdown = () => [];
/** What a turn of the rewind picker draws: its messages, for the window to draw. */
export class TurnViews {
  blocks(_: string, messages: readonly unknown[]) { return messages; }
  toggleExpanded() {}
}
/** Whether a message shows anything: a reply an interrupt left empty does not. */
export function showsAnything(message: { role: string; content?: unknown }): boolean {
  if (typeof message.content === "string") return message.content.trim() !== "";
  return Array.isArray(message.content) && message.content.some((b: { type?: string; text?: string }) => b.type !== "text" || !!b.text?.trim());
}
export const COLLAB_PROMPT_MESSAGE_TYPE = "collab-prompt";

// Named by files the picker reads from, never reached by it: the build drops them.
const never = (): never => { throw new Error("the session tree does not use this"); };
export { never as stripInlineMarkdown, never as isDotPlaceholder, never as isReasoningPlaceholder, never as LIVE_MODEL, never as appInterruptKeys, never as isDirective, never as read, never as derivedNode, never as resolveChildren, never as applyEdit };
