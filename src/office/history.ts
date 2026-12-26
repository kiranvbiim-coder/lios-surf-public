/** What the AI changed in an open file, newest last, and the way back for each. Kept while the file is open. */
export interface Change { id: number; at: number; what: string; /** Null once taken back; else answers null or, in plain words, why it could not. */ back: (() => Promise<string | null>) | null }
let count = 0;
export function record(history: Change[], what: string, back: () => Promise<string | null>): void {
  history.push({ id: ++count, at: Date.now(), what, back });
}
/** Takes one change back; answers why not when it could not. */
export async function takeBack(change: Change): Promise<string | null> {
  if (!change.back) return null;
  const why = await change.back();
  if (why === null) change.back = null;
  return why;
}
