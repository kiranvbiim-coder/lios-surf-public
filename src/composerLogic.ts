/** What the message box says when it is empty. The calm view never changes it; only the Developer view explains the shortcuts. */
export function placeholder(dev: boolean, ready: boolean, busy: boolean, starting = false): string {
  if (starting && !ready && !busy) return "Starting… what you type waits here";
  if (!dev) return "Type a message…";
  return ready ? "Message, / commands, @ files, # quick actions, ! to run a command" : busy ? "Add to the running task…" : "Type a message…";
}

/** The chip shown while a message waits for the AI to finish: "Queued", with a count only when several wait. */
export function queuedChip(queue: { steering: string[]; followUp: string[] }): string | null {
  const n = queue.steering.length + queue.followUp.length;
  return n === 0 ? null : n === 1 ? "Queued" : `Queued · ${n}`;
}

/** A model's id as a person would write it: "claude-haiku-4-5-20251001" is "Claude Haiku 4.5", "maker/gpt-5.2-codex:free" is "GPT-5.2 Codex". */
export function plainModel(id: string): string {
  const words = id.slice(id.lastIndexOf("/") + 1).replace(/:[a-z]+$/, "").replace(/-(?:20\d{6}|20\d\d-\d\d-\d\d|latest)$/, "").replace(/(\d)-(?=\d(?:-|$))/g, "$1.").split(/[-_\s]+/).filter(Boolean);
  const named = words.map((w) => (/^(gpt|glm)$/i.test(w) ? w.toUpperCase() : /^o\d/.test(w) ? w : w.replace(/^[a-z]/, (c) => c.toUpperCase())));
  return named.join(" ").replace(/^(GPT|GLM) (?=\d)/, "$1-") || id;
}

/** The model chip: the real model's name, or an invitation to pick one. Never a made-up label. Where the engine knows only its id, the id made readable. */
export function modelChip(model: { provider?: string; id: string; name?: string | null } | null | undefined): string {
  return !model || isStandIn(model) ? "Choose a model" : nameIsId(model) ? plainModel(model.id) : model.name!;
}
/** The engine gave no name for it, or repeated the id. */
export const nameIsId = (model: { id: string; name?: string | null }): boolean => !model.name || model.name === model.id;

/** The footer's facts after the engine says something changed: only what it named is replaced. */
export function withSessionChange<V extends { model?: unknown; thinkingLevel?: string; sessionName?: string }>(view: V | null, change: { model?: unknown; thinkingLevel?: string; title?: string }): V | null {
  if (!view) return view;
  return { ...view, ...(change.model ? { model: change.model } : {}), ...(change.thinkingLevel ? { thinkingLevel: change.thinkingLevel } : {}), ...(change.title ? { sessionName: change.title } : {}) };
}

/** The thinking level the footer names: nothing when it is off or unknown. */
export function thinkingChip(level: string | undefined): string | null {
  return level && level !== "off" && level !== "inherit" ? `Thinking: ${level}` : null;
}

/** The same while the chat is being opened: which model it has is not known yet, so nobody is asked to choose one. */
export function modelNow(model: Parameters<typeof modelChip>[0], starting: boolean): { label: string; choose: boolean } {
  return starting && !model ? { label: "Model", choose: false } : { label: modelChip(model), choose: !model || isStandIn(model) };
}

/** Before a real model is chosen the engine runs on a stand-in that nothing listens to; it is never presented as a model. */
export function isStandIn(model: { provider?: string } | null | undefined): boolean {
  return model?.provider === "lios-signin";
}

/** Typing with no chat open should open one: true when there is somewhere to open it and nothing is starting yet. */
export function shouldOpenChat(p: { ready: boolean; busy: boolean; starting: boolean; canOpen: boolean; typed: string }): boolean {
  return !p.ready && !p.busy && !p.starting && p.canOpen && p.typed.length > 0;
}

/** The chat on screen is a new one with nothing said in it: "New chat" has nothing to do but put the cursor in the message box. */
export function alreadyNew(phase: string, turns: readonly unknown[]): boolean {
  return phase === "ready" && turns.length === 0;
}

/** The sign-in buttons live in the running engine, so opening "Account and model" with no chat open has to start one (a person with a fresh install saw no Sign in at all). */
export function needsEngineForAccount(accountOpen: boolean, ready: boolean, phase: string): boolean {
  return accountOpen && !ready && (phase === "idle" || phase === "failed");
}

export type ThinkingItem = { level: string; checked: boolean };

/** The footer's thinking menu: exactly the levels the engine reports for this model, in its order, with the current one ticked. Empty when the model has none to pick. */
export function thinkingMenu(levels: string[] | undefined, current: string | undefined): ThinkingItem[] {
  return (levels ?? []).map((level) => ({ level, checked: level === current }));
}

/** The footer chip for thinking: always shown; says why it cannot be changed when the model offers no levels. With `auto`, the level the engine chose is said behind
 *  it when the engine says one. */
export function thinkingControl(levels: string[] | undefined, current: string | undefined, chose?: string): { label: string; name: string; items: ThinkingItem[]; disabledReason: string | null } {
  const items = thinkingMenu(levels, current);
  const label = `Thinking: ${current ?? "off"}${current === "auto" && chose && chose !== "auto" ? ` (${chose})` : ""}`;
  // The button's spoken name is the words drawn on it, so the level is never hidden behind a fixed name (a screen reader, and the installed-app driver, read the level from it).
  return { label, name: label, items, disabledReason: items.length > 1 ? null : "This model has no thinking levels to choose from" };
}

/** The line in the chat when the thinking level changes, worded as the terminal words it; nothing when it did not change or was never known. */
export function thinkingNotice(before: string | undefined, after: string | undefined): string | null {
  return before && after && before !== after ? `Thinking level changed: ${before} → ${after}` : null;
}

/** Shift+Tab and "Next thinking level": the level omp's own cycle would pick (the next one after the configured one in the model's list, wrapping; `inherit` counts as off).
 * The window picks it itself and applies it with `set_thinking_level`, because the engine's cycle command answers with `off` or `auto`, which the pinned wire type for its reply cannot read. */
export function nextThinkingLevel(levels: string[] | undefined, current: string | undefined): string | null {
  if (!levels || levels.length === 0) return null;
  const from = current === "inherit" ? "off" : current;
  const at = from ? levels.indexOf(from) : -1;
  return levels[(at + 1) % levels.length] ?? null;
}

/** Commands typed in the message box that change what the footer shows (model, thinking level, speed): after one ends the footer is read again, in case the engine changed it without saying so. */
export function changesFooter(message: string): boolean {
  return /^\/(?:effort|thinking|model|switch|modelpreset|fast|ultrafast|slow|sampling)(?:\s|$)/.test(message.trim());
}

/** The app is getting ready: its chat is being opened, or the launch work (projects, the last chat) has not finished deciding yet. */
export function startingNow(phase: string, launching: boolean): boolean {
  return phase === "starting" || (launching && phase === "idle");
}

/** A message while its chat is being opened: it can be sent already, it was sent and waits, or it has to stay in the box (a command, a picture). */
export type Early = "can" | "waits" | "stays";

/** The line under the message box while it is not ready: what becomes of the words in it. */
export function startingLine(starting: boolean, early: Early = "stays"): string | null {
  if (!starting) return null;
  return early === "waits" ? "Starting… your message goes by itself as soon as the chat is open."
    : early === "can" ? "Starting… you can write and send already; it goes as soon as the chat is open."
    : "Starting… your words are kept; press Send when this line is gone.";
}

/** What the message box does in each state. It is only switched off when there is neither a chat nor a way to open one; while the app is getting ready it stays open (a switched-off box loses the keyboard and drops what is typed). */
export function boxState(p: { ready: boolean; busy: boolean; starting: boolean; canOpen: boolean; early?: Early }): { typable: boolean; placeholder: string; line: string | null } {
  const starting = p.starting && !p.ready && !p.busy;
  return { typable: p.ready || p.busy || p.starting || p.canOpen, placeholder: placeholder(false, p.ready, p.busy, starting), line: startingLine(starting, p.early) };
}

/** A box that has just become usable takes the keyboard unless an input already holds it (a switched-off box drops the focus and nothing gives it back). */
export function shouldTakeFocus(activeTag: string | null): boolean {
  return activeTag !== "TEXTAREA" && activeTag !== "INPUT" && activeTag !== "SELECT";
}

/** Words that come into the box from a button (an example, a skill, a rewind): what was begun there is never lost, it stays above them. */
/** An idea pressed: it takes the place of an idea that stands in the box untouched; the person's own words stay, and it goes on a new line below them. */
export const withIdea = (had: string, text: string, ideas: ReadonlySet<string> | undefined): string => (ideas?.has(had.trim()) ? text : withBegun(had, text));
export function withBegun(had: string, text: string): string {
  return !had.trim() || text.includes(had.trim()) ? text : had.includes(text) ? had : `${had.trimEnd()}\n\n${text}`;
}
