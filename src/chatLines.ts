import type { DialogAnswer, UiEvent } from "./ipc";
import { ux } from "./uxText";

/** The host's own refusal, worded by the host (govern.rs / file_gate.rs), as the line the chat shows. It reaches the person on the
 *  event itself, so it is there even when the AI is paused, cut off or says nothing about it. Other decisions ("asked the person",
 *  "changed on its own") have their own card or "Changed in ..." line and show nothing here. */
export function refusalLine(event: UiEvent): string | null {
  return event.kind === "decision" && event.outcome.startsWith("refused") && event.text.trim() ? event.text : null;
}

/** Whether this answer skips a question form: the turn then ends as aborted, and the chat says so. */
export function skipsQuestion(answer: DialogAnswer, pending: { id: string; dialog: { type: string } }[], id: string): boolean {
  return answer.type === "cancel" && pending.some((p) => p.id === id && p.dialog.type === "form");
}

/** The line a turn that did not complete leaves in the chat (`null` for a completed turn). */
export function endedLine(status: string, error: string | null, skipped: boolean): string | null {
  if (status === "completed") return null;
  if (status === "aborted") return skipped ? ux.skippedQuestion : "Stopped.";
  // The engine's own words for what went wrong, as it said them (the host has hidden secrets and the engine's name).
  return error ?? `The turn ended (${status}).`;
}
