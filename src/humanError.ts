import { failureSentence } from "./suiteDirectory";
import { ux } from "./uxText";

/** Turns the raw text of an operating-system or engine error into a sentence a person can act on. Unknown errors are
 *  kept as they are (so nothing is hidden) but never shown alone: the first line says what to do. */
export function humanError(e: unknown, doing = "do that"): string {
  const raw = String(e).replace(/^Error:\s*/, "");
  const known = knownError(raw);
  return known ?? `Couldn't ${doing}. ${raw}`;
}

function knownError(raw: string): string | null {
  if (/No such file or directory|os error 2\b|cannot find the (file|path)/i.test(raw)) return ux.folderGone;
  if (/Permission denied|os error 13\b|Access is denied/i.test(raw)) return ux.notAllowed;
  if (/No space left|os error 28\b|disk full/i.test(raw)) return ux.lowDisk;
  return null;
}

/** For failures where a raw message must never reach the screen: the known computer problems in their own sentence, a message
 *  the app already wrote in plain words as it is, and anything else as the given sentence. */
export function humanErrorOr(e: unknown, fallback: string): string {
  const raw = String(e).replace(/^Error:\s*/, "");
  return knownError(raw) ?? failureSentence(raw, fallback);
}
