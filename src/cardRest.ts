// A card that asks something must never be answered by a press that was meant for something else: the person aims at Send, a card comes up, and its first answer lies
// under the pointer. (Builds 8 and 9 answered cards "by themselves" at random times; no trace was kept then. This holds whatever it was.)
import { createContext } from "react";
import { typedWithin } from "./answerTrace";

/** For so long a card that has just been drawn takes no press and no key. The next card in the same place is a new one. */
export const REST_MS = 600;

/** One drawn card. Each method says whether the event is to be kept from the card. */
export class CardRest {
  /** The keys that went down on this card itself. Another key arms only itself: one that is held from before stays the old press. */
  private armed = new Set<string | undefined>();
  constructor(private readonly drawnAt: number) {}
  private fresh(now: number) { return now - this.drawnAt < REST_MS; }
  /** Only a key that went down on the card, after its rest and not as the repeat of a held one, may answer. */
  keyDown(e: { key?: string; repeat?: boolean }, now: number): boolean {
    if (this.fresh(now) || (e.repeat && !this.armed.has(e.key))) return true;
    this.armed.add(e.key);
    return false;
  }
  /** `detail` 0 is a click a key made (Enter, or Space on its way up). The system's own press for a screen reader comes as 1. */
  click(e: { detail: number; isTrusted: boolean }, now: number): boolean {
    return this.fresh(now) || (e.isTrusted && e.detail === 0 && !this.armed.has("Enter") && !this.armed.has(" "));
  }
}

/** Whether a card may take the keyboard: never from a field the person is writing in. It is announced all the same and reached with Tab. */
export function mayTakeFocus(active: { tagName?: string; value?: string } | null, writing: boolean): boolean {
  const field = active?.tagName === "TEXTAREA" || active?.tagName === "INPUT";
  return !field || (!active?.value && !writing);
}
export const takesFocusNow = (): boolean => typeof document === "undefined" || mayTakeFocus(document.activeElement as { tagName?: string; value?: string } | null, typedWithin(2000));
export const TakesFocus = createContext(true);
