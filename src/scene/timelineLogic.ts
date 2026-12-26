/** A line of moments with a head that is moved along it. Numbers only. */
export interface Moment { id: string; /** "14:05 today" */ when: string; /** What it was: "Changed bond-funds.docx". */ what: string; kind: "start" | "yours" | "assistant" | "back"; /** How many files. */ files: number }
/** Every moment has the same room, however long nothing happened between two: each can be reached. */
export const placeOfMoment = (i: number, n: number, width: number): number => n < 2 ? width / 2 : i * width / (n - 1);
export const momentAt = (x: number, n: number, width: number): number => n < 2 ? 0 : Math.max(0, Math.min(n - 1, Math.round(x / width * (n - 1))));
export function keyTo(key: string, i: number, n: number): number | null {
  const far = Math.max(1, Math.round(n / 10)), to = ({ ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, PageDown: i - far, PageUp: i + far, Home: 0, End: n - 1 } as Record<string, number>)[key];
  return to === undefined ? null : Math.max(0, Math.min(n - 1, to));
}
export const momentWords = (m: Moment): string => `${m.when}: ${m.what}${m.files ? `, ${m.files} ${m.files === 1 ? "file" : "files"}` : ""}`;
/** The height of its mark, 0 to 1: more files, taller, but one file is already seen well. */
export const tall = (m: Moment): number => Math.min(1, .34 + Math.log2(1 + m.files) * .17);
