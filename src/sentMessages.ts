import { forgetSaid } from "./learnt";
/** The messages sent from this window, newest first: for the Up key, `#undo` and the search. Kept in the window's own storage. */
const KEY = "lios.history";
const MOST = 100;
/** All of them together, in characters. */
const ROOM = 400_000;

export function sentMessages(): string[] {
  try { const kept = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(kept) ? kept.filter((m) => typeof m === "string") : []; } catch { return []; /* a damaged value: the list begins again */ }
}

/** A line that carries a key: a command with a header, a token or a password in it, or a key by its shape anywhere. */
const KEYED = /^[/!$][^]*(authorization|bearer|header|token|api[-_ ]?key|password|passwd|secret|credential)|\b(sk|pk|ghp|gho|github_pat|glpat|xox[abpr]|AKIA|AIza)[-_A-Za-z0-9]{16,}|\bBearer\s+\S{12,}/i;

/** The list with one more. A line with a key in it is not remembered. Storage that is full or missing loses the copy, never the message being sent. */
export function withSent(all: string[], message: string): string[] {
  if (KEYED.test(message)) return all;
  const next = [message, ...all.filter((m) => m !== message)].slice(0, MOST);
  let room = ROOM;
  const over = next.findIndex((m) => (room -= m.length) < 0);
  try { localStorage.setItem(KEY, JSON.stringify(over < 0 ? next : next.slice(0, over))); } catch { /* see above */ }
  return next;
}

/** The words of a chat that was deleted go with it: they are no longer found with the Up key, in the search, nor offered while one types. */
export function forgetSent(said: readonly string[]): void {
  forgetSaid(said);
  const gone = new Set(said), all = sentMessages(), left = all.filter((m) => !gone.has(m));
  if (left.length === all.length) return;
  try { localStorage.setItem(KEY, JSON.stringify(left)); } catch { /* storage may be closed: there is nothing in it then either */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("lios-sent"));
}
