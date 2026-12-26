// The one place where sharing learns who the others are. The part that signs people in (src/together) offers it here;
// until it does, everything stays with one person and no screen offers to share.
import { useEffect, useReducer } from "react";
import type { DocsSource, PeopleSource, PersonId } from "../../team/ui/source.ts";

export interface Together {
  source: PeopleSource;
  docs: DocsSource;
  /** The three numbers were compared with this person. Until then they stand as "Not checked yet" wherever something is shared. */
  checked(person: PersonId): boolean;
  /** Shows a shared document where shared documents are read and written. */
  show(id: string): void;
  /** Shows where a person is invited. */
  invite?(): void;
}

let get: () => Together | null = () => null;
let look: (draw: () => void) => () => void = () => () => {};
/** `watch` is called while a screen that can offer Share stands: whatever has to be fetched for that begins there, and `draw` says that the answer changed. */
export const offerTogether = (next: () => Together | null, watch: typeof look = () => () => {}): void => { get = next; look = watch; };
export const together = (): Together | null => get();
export function useTogether(): Together | null {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => look(draw), []);
  return get();
}
