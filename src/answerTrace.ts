// How a dialog was answered, for the audit line in the app's own log: the kind of input event that reached the card (a click, a key, or
// nothing at all), whether the system made it (isTrusted), where, on which button, and how long the card had been showing. Content-free:
// button words only, a key's name only when it is a button that took it, never text a person typed.

export interface InputNote { type: string; key?: string; trusted: boolean; detail: number; x: number; y: number; target: string; at: number }

export interface TraceFacts { last: InputNote | null; now: number; shownAt: number | null; focused: boolean }

/** The button words (or `other`) of the element an event landed on. */
export function targetLabel(el: { tagName?: string; textContent?: string | null; closest?: (s: string) => unknown } | null): string {
  const button = el && typeof el.closest === "function" ? (el.closest("button") as { textContent?: string | null } | null) : null;
  const text = (button?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  return button ? text || "button" : "other";
}

export function describeAnswer(f: TraceFacts): string {
  const shown = f.shownAt === null ? "unknown" : `${Math.max(0, f.now - f.shownAt)}ms`;
  const focus = `focus=${f.focused}`;
  const l = f.last;
  if (!l || f.now - l.at > 2000) {
    return `via=no-input-event ${focus} shown-for=${shown}${l ? ` last-input=${l.type}:${f.now - l.at}ms-ago` : ""}`;
  }
  const key = l.type === "keydown" && l.target !== "other" && l.key ? ` key=${l.key.length > 1 || l.key === " " ? JSON.stringify(l.key) : "char"}` : "";
  return `via=${l.type}${key} trusted=${l.trusted} detail=${l.detail} at=${Math.round(l.x)},${Math.round(l.y)} target=${JSON.stringify(l.target)} ${focus} shown-for=${shown} input-ago=${f.now - l.at}ms`;
}

/** The press behind an answer, as a field the host can judge: a yes without one is not taken. */
export interface Press { trusted: boolean; shownForMs: number; agoMs: number }
export function pressOf(f: TraceFacts): Press | null {
  return f.last && f.shownAt !== null ? { trusted: f.last.trusted, shownForMs: Math.max(0, f.now - f.shownAt), agoMs: Math.max(0, f.now - f.last.at) } : null;
}

let last: InputNote | null = null;
/** Whether a key went down in the last `ms` milliseconds. */
export const typedWithin = (ms: number, now = Date.now()): boolean => last?.type === "keydown" && now - last.at < ms;
const shown = new Map<string, number>();

export function noteShown(id: string, at = Date.now()) {
  if (shown.size > 64) shown.clear();
  shown.set(id, at);
}

export const pressFor = (id: string, now = Date.now()): Press | null => pressOf({ last, now, shownAt: shown.get(id) ?? null, focused: true });

export function traceFor(id: string, now = Date.now(), focused = typeof document !== "undefined" && document.hasFocus()): string {
  return describeAnswer({ last, now, shownAt: shown.get(id) ?? null, focused });
}

/** Listens, before anything else sees the event, to every click and key press in the window. Returns the way to stop. */
export function watchInput(target: Pick<Window, "addEventListener" | "removeEventListener"> = window): () => void {
  const on = (e: Event) => {
    const m = e as MouseEvent & KeyboardEvent;
    last = {
      type: e.type,
      key: e.type === "keydown" ? m.key : undefined,
      trusted: e.isTrusted,
      detail: typeof m.detail === "number" ? m.detail : 0,
      x: m.clientX ?? 0,
      y: m.clientY ?? 0,
      target: targetLabel(e.target as never),
      at: Date.now(),
    };
  };
  const kinds = ["click", "keydown", "pointerdown", "mousedown"];
  kinds.forEach((k) => target.addEventListener(k, on, true));
  return () => kinds.forEach((k) => target.removeEventListener(k, on, true));
}
