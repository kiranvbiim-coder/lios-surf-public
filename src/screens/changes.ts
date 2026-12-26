/** What the AI changed on screens in this run of the app, each with its way back. */
export interface Change {
  id: number;
  /** The chat whose AI made it. */
  run: number;
  /** The screen's title. */
  title: string;
  /** The screen's id, when the change was made on an open screen: its card shows only while that screen is open. */
  screen?: string;
  said: string;
  undo: () => Promise<string | null>;
  /** Why it could not be taken back. */
  wrong?: string;
  busy?: boolean;
  /** Called when it is kept or taken back: what was kept for it goes. */
  gone?: () => void;
}

/** As many as are kept: an older change is taken back in the screen's own history. */
const MOST = 30;
let list: readonly Change[] = [];
let next = 0;
const hearing = new Set<() => void>();
const set = (changes: readonly Change[]) => { list = changes; for (const hear of hearing) hear(); };

export const changes = (): readonly Change[] => list;
export function hearChanges(hear: () => void): () => void {
  hearing.add(hear);
  return () => { hearing.delete(hear); };
}

/** The cards to show: a closed sheet's would pile up over whatever is open (B5). They are kept, and come back with their sheet. */
export const shownChanges = (all: readonly Change[], open: readonly { id: string }[]) => all.filter((c) => !c.screen || open.some((s) => s.id === c.screen));

export const noteChange = (change: Pick<Change, "run" | "title" | "screen" | "said" | "undo" | "gone">) => set([...list, { ...change, id: next++ }].slice(-MOST));
export const forgetChange = (id: number) => { list.find((c) => c.id === id)?.gone?.(); set(list.filter((c) => c.id !== id)); };
const mark = (id: number, patch: Partial<Change>) => set(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

export async function takeBack(id: number): Promise<void> {
  const change = list.find((c) => c.id === id);
  if (!change || change.busy) return;
  mark(id, { busy: true, wrong: undefined });
  const wrong = await change.undo().catch((error: unknown) => `It could not be taken back. ${error instanceof Error ? error.message : String(error)}`);
  if (wrong === null) forgetChange(id);
  else mark(id, { busy: false, wrong });
}
