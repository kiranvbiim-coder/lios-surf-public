/** What LiOS has learnt of the person's own words, for the grey suggestions: kept in this window's own storage on this computer, in a backup only on a yes when it is made (backup/Backup.tsx), never sent.
 *  A message with a key, a password, a card or an account number in it is not learnt at all; pasted words are left out. */
import { invoke } from "./host";
import { quiet } from "./failed";

const KEY = "lios-learnt", MOST = 400, ROOM = 200_000;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function learnt(store: Store = localStorage): string[] {
  try { const kept = JSON.parse(store.getItem(KEY) ?? "[]"); return Array.isArray(kept) ? kept.filter((m) => typeof m === "string") : []; } catch { return []; /* a damaged list is begun again */ }
}
const keep = (all: string[], store: Store): void => {
  const next = all.slice(0, MOST);
  let room = ROOM;
  const over = next.findIndex((m) => (room -= m.length) < 0);
  try { store.setItem(KEY, JSON.stringify(over < 0 ? next : next.slice(0, over))); } catch { /* a full storage learns no more */ }
};

/** The message without what was pasted into it; null where a longer paste was edited afterwards and can no longer be told apart. */
export function ownWords(message: string, pasted: readonly string[]): string | null {
  let own = message.replaceAll("\r\n", "\n");
  for (const block of pasted.map((p) => p.replaceAll("\r\n", "\n").trim()).filter(Boolean)) {
    if (own.includes(block)) own = own.split(block).join("\n");
    else if (block.length > 20) return null;
  }
  return own.trim() || null;
}

export async function learn(message: string, pasted: readonly string[], store: Store = localStorage): Promise<void> {
  const own = ownWords(message, pasted);
  // Asked about the whole message: a secret anywhere in it, pasted or typed, and none of it is learnt. No answer counts as no.
  if (own === null || !(await invoke<boolean>("may_learn", { text: message }).catch((e) => { quiet("nothing is learnt from this message")(e); return false; }))) return;
  keep([own, ...learnt(store).filter((m) => m !== own)], store);
  if (typeof window !== "undefined") window.dispatchEvent(new Event("lios-learnt"));
}

const bare = (word: string): string => word.toLowerCase().replace(/^[("'“‘]+|[)"'”’.,;:!?]+$/g, "");
/** The words learnt: those written at least twice, the most written first. */
export function learntWords(store: Store = localStorage): string[] {
  const counts = new Map<string, number>();
  for (const message of learnt(store)) for (const word of message.split(/\s+/).map(bare)) if (word.length > 1) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([w]) => w);
}
export function forgetWord(word: string, store: Store = localStorage): void {
  keep(learnt(store).map((m) => m.split("\n").map((line) => line.split(/\s+/).filter((w) => bare(w) !== word).join(" ")).join("\n")).filter((m) => m.trim()), store);
}
export const forgetLearnt = (store: Store = localStorage): void => store.removeItem(KEY);
/** A deleted chat's words go too: what was learnt from a message is the message, or what is left of it without the paste. */
export function forgetSaid(said: readonly string[], store: Store | undefined = typeof localStorage === "undefined" ? undefined : localStorage): void {
  if (!store) return;
  const all = learnt(store), left = all.filter((own) => !said.some((m) => m === own || own.split("\n").every((part) => m.includes(part))));
  if (left.length !== all.length) keep(left, store);
}
