/** What a page heard last, and when: it stands there again when the page is opened again, for as long as the window is open. */
export interface Heard<T> { said: T; at: Date }
const kept = new Map<string, Heard<unknown>>();
export const heard = <T,>(who: string): Heard<T> | null => (kept.get(who) as Heard<T> | undefined) ?? null;
export function hear<T>(who: string, said: T, at = new Date()): Heard<T> { const h = { said, at }; kept.set(who, h); return h; }
export const forget = (who: string): void => { kept.delete(who); };
/** "14:05": the clock of the person. */
export const clock = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
