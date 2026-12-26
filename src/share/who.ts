// The words on every piece of work that say who has it.
import type { Person, PersonId } from "../../team/ui/source.ts";

export const andList = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** "Only you", "You and Divya", "You, Divya and 3 others". `everyone`: the whole team, whoever joins later too. */
export function whoHas(ids: readonly PersonId[], me: PersonId, people: readonly Person[], everyone = false): string {
  if (everyone) return "Everyone";
  const others = ids.filter((id) => id !== me).map((id) => people.find((p) => p.id === id)?.name ?? "someone");
  if (!others.length) return "Only you";
  return andList(["You", ...(others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} others`] : others)]);
}
