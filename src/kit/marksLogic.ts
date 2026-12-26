/** One mark: where it stands on the whole length (0 to 1) and what it is called. */
export interface Place { at: number; name: string }

/** At most `most` of them, spread evenly; the first and the last stay. */
export function thin<T>(all: T[], most: number): T[] {
  if (all.length <= most) return all;
  return Array.from({ length: most }, (_, i) => all[Math.round(i * (all.length - 1) / (most - 1))]);
}
/** The part that is being read: the last one that begins above the upper third of what is seen. */
export function inView(places: Place[], top: number, high: number): number {
  let now = 0;
  for (let i = 0; i < places.length && places[i].at <= top + high / 3; i++) now = i;
  return now;
}
